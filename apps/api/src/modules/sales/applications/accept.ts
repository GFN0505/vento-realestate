import {
  type AcceptApplicationOutput,
  type acceptApplicationInput,
  CONTACT_KIND_LABELS,
  hasPermission,
  KYC_ID_TYPE_LABELS,
  type KycDocumentKind,
  lagosTodayIso,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { buyerProfiles, salesApplicationDetails, salesApplications } from '@/db/schema'
import { conflict, forbidden } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockContactKeys } from '@/modules/contacts/contact-match'
import {
  heldReviewFiles,
  type ReviewCopy,
  recordReviewCopies,
  settleReviewCopies,
} from '@/modules/files/files.records'
import { loadProject } from '@/modules/projects/project-access'
import { resealForContact } from '@/pii/application-ids'
import { lockKycIds } from '@/pii/rotation'
import { buyerArchivedConflict, loadBuyer } from '../buyer-access'
import { addRoleToContactCore, createBuyerCore } from '../buyers.service'
import { type KycChanges, type KycDocumentToAdd, saveKycCore } from '../kyc.service'
import { type KycRow, loadKyc } from '../kyc-read'
import {
  type ApplicationRecord,
  applicationMetadata,
  applicationTarget,
  assertWaiting,
  loadApplication,
} from './application-access'
import { interestFacts } from './application-interest'
import { idHolder } from './matches'

// Accept (plan §4, decision 0047): the applicant becomes a buyer, as a new contact or the one the
// duplicate panel named, with KYC saved exactly as the KYC sheet saves it (the same core: the
// same-ID check, a complete save goes pending, a change to verified details sends it back, a flag
// stays) and the accepter as its maker, so someone else verifies. On an existing buyer the
// application only fills KYC blanks (plan §12). The scans become kept KYC files as the
// accepter's, copied in the bucket only once the Accept has committed; the ID number is re-sealed
// for the buyer inside pii/. Nothing is reserved and no price is read or written. The joint
// applicant is never a contact.

type Ctx = ServiceContext
type Input = z.output<typeof acceptApplicationInput>
type Details = typeof salesApplicationDetails.$inferSelect

const KYC_NEEDED = 'Only people who handle KYC can accept applications.'

async function loadDetails(db: DbOrTx, app: ApplicationRecord): Promise<Details | undefined> {
  const [row] = await db
    .select()
    .from(salesApplicationDetails)
    .where(
      and(
        eq(salesApplicationDetails.organizationId, app.organizationId),
        eq(salesApplicationDetails.applicationId, app.id),
      ),
    )
  return row
}

/** The scans still held for review, by the KYC document kind each becomes. */
function heldIds(d: Details): { kind: KycDocumentKind; fileId: string }[] {
  return [
    ...(d.idScanFileId ? [{ kind: 'id_scan' as const, fileId: d.idScanFileId }] : []),
    ...(d.cacFileId ? [{ kind: 'cac_certificate' as const, fileId: d.cacFileId }] : []),
  ]
}

/**
 * New: refused when the number is on another live individual buyer's own KYC (owner answer 4):
 * then it's that person (Use them) or someone else's ID (decline). Named only when in scope.
 */
async function assertIdNotTaken(tx: DbOrTx, ctx: Ctx, d: Details): Promise<void> {
  if (d.kind !== 'individual' || !d.idNumberHash) return
  const [other] = await idHolder(tx, ctx, d.idNumberHash)
  if (!other) return
  const label = KYC_ID_TYPE_LABELS[d.idType]
  throw other.inScope
    ? conflict(
        'id_number_taken',
        `This ${label} is already on ${other.name}'s KYC. Use ${other.name}, or decline.`,
        { contact: { id: other.id, name: other.name } },
      )
    : conflict(
        'id_number_taken',
        `This ${label} is already on another buyer's KYC, so it can't be a new buyer. Decline it, or ask a manager to check.`,
      )
}

/** The buyer it becomes: a new contact, or the one named (role added and blanks filled). */
async function becomeBuyer(
  tx: DbOrTx,
  ctx: Ctx,
  d: Details,
  as: Input['as'],
): Promise<{ id: string; mode: 'new' | 'existing' }> {
  if (as.mode === 'new') {
    await assertIdNotTaken(tx, ctx, d)
    const created = await createBuyerCore(
      tx,
      ctx,
      {
        kind: d.kind,
        name: d.name,
        phone: d.phone,
        email: d.email,
        address: d.address,
        rcNumber: d.rcNumber,
        country: d.country,
        city: null,
        timeZone: as.timeZone,
        duplicateOverride: as.duplicateOverride,
      },
      { via: 'application' },
    )
    return { id: created.id, mode: 'new' }
  }
  if (await isBuyer(tx, ctx, as.contactId)) {
    // A buyer outside the caller's buyers is NOT_FOUND (buyerScope), as everywhere.
    const current = await loadBuyer(tx, ctx, as.contactId)
    if (current.archivedAt) throw buyerArchivedConflict(current.name)
    assertSameKind(current, d)
    return { id: current.id, mode: 'existing' }
  }
  const added = await addRoleToContactCore(
    tx,
    ctx,
    {
      contactId: as.contactId,
      email: d.email,
      country: d.country,
      city: null,
      timeZone: as.timeZone,
    },
    {
      via: 'application',
      fill: { phone: d.phone, rcNumber: d.rcNumber },
      // After the core's visibility check (a contact they can't open is NOT_FOUND), before it
      // writes or checks the RC number: a person is never given a company's.
      check: (c) => assertSameKind(c, d),
    },
  )
  return { id: added.id, mode: 'existing' }
}

/** Whether the contact already has the buyer role (archived or not). */
async function isBuyer(tx: DbOrTx, ctx: Ctx, contactId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: buyerProfiles.contactId })
    .from(buyerProfiles)
    .where(
      and(
        eq(buyerProfiles.organizationId, ctx.organizationId),
        eq(buyerProfiles.contactId, contactId),
      ),
    )
  return row !== undefined
}

/** A company's application is for a company; a person's for a person. */
export function assertSameKind(
  c: { name: string; kind: Details['kind'] },
  d: Pick<Details, 'kind'>,
) {
  if (c.kind === d.kind) return
  throw conflict(
    'kind_mismatch',
    `This application is from a ${CONTACT_KIND_LABELS[d.kind].toLowerCase()}, but ${c.name} is a ${CONTACT_KIND_LABELS[c.kind].toLowerCase()}. Accept it as a new buyer, or decline.`,
  )
}

/**
 * An existing buyer's KYC keeps its ID: the application's number must be the same one. A
 * different number is a change only someone on the buyer's KYC sheet makes, never Accept.
 */
function assertSameId(d: Details, k: KycRow, b: { id: string; name: string }): void {
  if (!k.idNumberHash || !d.idNumberHash || k.idNumberHash.equals(d.idNumberHash)) return
  throw conflict(
    'id_differs',
    `This ID differs from ${b.name}'s KYC. Open ${b.name} to change it.`,
    {
      contact: { id: b.id, name: b.name },
    },
  )
}

/**
 * What the application gives the buyer's KYC, as a sheet save that fills blanks only (plan §12):
 * a value the KYC has is kept (`undefined` keeps it). The ID comes only with its number, when the
 * KYC has none. A public-office declaration is never undone: one on the KYC stays with its note,
 * and the applicant's own declaration is taken over a "no". A new buyer's KYC is all blanks.
 */
export function kycFill(d: Details, k: KycRow, contactAddress: string | null): KycChanges {
  const id = k.idNumberHash
    ? {}
    : { idType: d.idType, idIssuingCountry: d.idIssuingCountry, idExpiresOn: d.idExpiresOn }
  const person =
    d.kind === 'company'
      ? k.directorName === null && { directorName: d.directorName }
      : k.occupation === null && { occupation: d.occupation }
  const funds = k.sourceOfFunds === null &&
    d.sourceOfFunds !== null && {
      sourceOfFunds: d.sourceOfFunds,
      sourceOfFundsNote: d.sourceOfFundsNote,
    }
  const pep =
    k.pep === true
      ? {}
      : d.pep
        ? { pep: true, pepNote: d.pepNote }
        : k.pep === null
          ? { pep: false, pepNote: null }
          : {}
  return {
    ...id,
    ...person,
    ...funds,
    ...pep,
    ...(contactAddress === null && { address: d.address }),
  }
}

/**
 * Accept an application (sales.create and compliance.edit). See the contract for the refusals.
 * Nothing is written to the bucket until the Accept commits (kept/ can't be deleted, so a refused
 * or lost Accept must leave nothing there); the copies are then made at once, or by the files
 * sweep if that is interrupted.
 */
export async function acceptApplication(
  ctx: Ctx,
  input: Input,
  now: Date = new Date(),
): Promise<AcceptApplicationOutput> {
  if (!hasPermission(ctx.member.permissions, 'compliance', 'edit')) {
    throw forbidden('compliance_needed', KYC_NEEDED)
  }
  const peek = await loadApplication(ctx.db, ctx, input.id)
  assertWaiting(peek, input.expectedVersion)
  const done = await ctx.db.transaction(async (tx) => {
    // Lock order (plan §4): project → application → contact keys → KYC ids → contact → KYC.
    const project = await loadProject(tx, ctx, peek.projectId, { lock: 'no key update' })
    const app = await loadApplication(tx, ctx, input.id, { lock: true })
    assertWaiting(app, input.expectedVersion)
    await lockContactKeys(tx, ctx.organizationId)
    await lockKycIds(tx, ctx.organizationId)
    // Read after the KYC-ids lock: a key rotation that re-sealed it meanwhile has committed.
    const d = await loadDetails(tx, app)
    if (!d) throw new Error('A waiting application has no details')
    const held = heldIds(d)
    const files = await heldReviewFiles(
      tx,
      ctx.organizationId,
      held.map((h) => h.fileId),
    )
    // Every scan is kept before it's released: one missing here is lost data, not a refusal.
    if (files.length !== held.length) throw new Error('A file held for review is missing')
    const buyer = await becomeBuyer(tx, ctx, d, input.as)
    const b = await loadBuyer(tx, ctx, buyer.id, { lock: 'update' })
    if (b.archivedAt) throw buyerArchivedConflict(b.name)
    const k = await loadKyc(tx, ctx, b.id, { lock: true })
    assertSameId(d, k, b)
    const copies = await recordReviewCopies(tx, ctx, files, 'kyc_document')
    // Checked after every refusal: an invariant of a submit, not something to answer with.
    if (!d.idNumberCiphertext || !d.idNumberKeyId) {
      throw new Error('A waiting application has no sealed ID number')
    }
    const sealed = k.idNumberHash
      ? undefined
      : await resealForContact(
          tx,
          ctx.organizationId,
          app.id,
          { ciphertext: d.idNumberCiphertext, keyId: d.idNumberKeyId },
          b.id,
          { type: d.idType, country: d.idIssuingCountry },
        )
    const kycStatus = await saveKycCore(tx, ctx, b, k, kycFill(d, k, b.address), {
      sealed,
      documents: keptDocuments(held, copies),
      via: 'application',
    })
    await tx
      .update(salesApplications)
      .set({
        status: 'accepted',
        contactId: b.id,
        decidedAt: now,
        decidedByUserId: ctx.user.id,
        version: sql`${salesApplications.version} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(salesApplications.organizationId, ctx.organizationId),
          eq(salesApplications.id, app.id),
        ),
      )
    // The number now lives sealed on the buyer's KYC, the scans as kept KYC files (0047). The
    // review files stay until their copies are made (settleReviewCopies releases them).
    await tx
      .update(salesApplicationDetails)
      .set({
        idNumberCiphertext: null,
        idNumberKeyId: null,
        idNumberHash: null,
        idScanFileId: null,
        cacFileId: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(salesApplicationDetails.organizationId, ctx.organizationId),
          eq(salesApplicationDetails.id, d.id),
        ),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.application.accepted',
      actor: actorOf(ctx),
      target: applicationTarget(app, project.name),
      metadata: { ...applicationMetadata(app), mode: buyer.mode, contactId: b.id },
      at: now,
    })
    const interest = await interestFacts(
      tx,
      ctx.organizationId,
      app.projectId,
      {
        unitId: d.interestUnitId,
        unitTypeId: d.interestUnitTypeId,
        planTemplateId: d.interestPlanTemplateId,
      },
      { today: lagosTodayIso(now), landOn: ctx.features.has('land') },
    )
    const output: AcceptApplicationOutput = {
      contactId: b.id,
      name: b.name,
      kycStatus,
      interest: interest
        ? {
            unit: interest.unit,
            unitType: interest.unitType,
            plan: interest.plan,
            label: interest.label,
            sellable: interest.sellable,
          }
        : null,
    }
    return { output, copies }
  })
  await settleAfterCommit(ctx, done.copies)
  return done.output
}

/** The Accept stands whatever the bucket says: a copy not made now is the files sweep's. */
async function settleAfterCommit(ctx: Ctx, copies: readonly ReviewCopy[]): Promise<void> {
  try {
    await settleReviewCopies(ctx.db, ctx.storage, {
      organizationId: ctx.organizationId,
      ids: copies.map((c) => c.keptId),
    })
  } catch (error) {
    logger.warn('application_copy_deferred', {
      organizationId: ctx.organizationId,
      error: error instanceof Error ? error.name : 'unknown',
    })
  }
}

/** Each held scan's kept copy as the KYC document it becomes (already attached). */
function keptDocuments(
  held: readonly { kind: KycDocumentKind; fileId: string }[],
  copies: readonly ReviewCopy[],
): KycDocumentToAdd[] {
  return held.flatMap((h) => {
    const copy = copies.find((c) => c.fromId === h.fileId)
    return copy ? [{ kind: h.kind, fileId: copy.keptId, attached: true }] : []
  })
}

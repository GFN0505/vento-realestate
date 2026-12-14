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
import { recordAudit } from '@/modules/audit/audit.service'
import { lockContactKeys } from '@/modules/contacts/contact-match'
import {
  heldReviewFiles,
  type KeptReviewCopy,
  keepReviewCopies,
  recordKeptCopies,
  releaseReviewFiles,
} from '@/modules/files/files.records'
import { loadProject } from '@/modules/projects/project-access'
import { resealForContact } from '@/pii/application-ids'
import { lockKycIds } from '@/pii/rotation'
import { buyerArchivedConflict, loadBuyer } from '../buyer-access'
import { addRoleToContactCore, createBuyerCore } from '../buyers.service'
import { type KycChanges, type KycDocumentToAdd, saveKycCore } from '../kyc.service'
import { loadKyc } from '../kyc-read'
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
// stays) and the accepter as its maker, so someone else verifies. The scans are copied to kept
// KYC files as the accepter's; the ID number is re-sealed for the buyer inside pii/. Nothing is
// reserved and no price is read or written. The joint applicant is never a contact.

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
    { via: 'application', fill: { phone: d.phone, rcNumber: d.rcNumber } },
  )
  // After the core's visibility check (a contact they can't open is NOT_FOUND); a refusal here
  // rolls its writes back with the rest.
  assertSameKind(added, d)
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
 * The KYC the application gives, as a sheet save: a value it didn't give (source of funds below
 * the threshold) keeps what the buyer has. The address fills a blank only (contacts keep theirs).
 */
function kycChanges(d: Details, contactAddress: string | null): KycChanges {
  return {
    idType: d.idType,
    idIssuingCountry: d.idIssuingCountry,
    idExpiresOn: d.idExpiresOn,
    ...(d.kind === 'company' ? { directorName: d.directorName } : { occupation: d.occupation }),
    ...(d.sourceOfFunds && {
      sourceOfFunds: d.sourceOfFunds,
      sourceOfFundsNote: d.sourceOfFundsNote,
    }),
    pep: d.pep,
    pepNote: d.pepNote,
    ...(contactAddress === null && { address: d.address }),
  }
}

/**
 * Accept an application (sales.create and compliance.edit). See the contract for the refusals.
 * The scans are copied to `kept/` before the transaction; if it then refuses, the copies are
 * orphans nothing points at (attachFile's accepted risk).
 */
export async function acceptApplication(
  ctx: Ctx,
  input: Input,
  now: Date = new Date(),
): Promise<AcceptApplicationOutput> {
  if (!hasPermission(ctx.member.permissions, 'compliance', 'edit')) {
    throw forbidden('compliance_needed', KYC_NEEDED)
  }
  // Checked before any bytes are copied, so a stale or decided review copies nothing.
  const peek = await loadApplication(ctx.db, ctx, input.id)
  assertWaiting(peek, input.expectedVersion)
  const before = await loadDetails(ctx.db, peek)
  const held = before ? heldIds(before) : []
  const files = await heldReviewFiles(
    ctx.db,
    ctx.organizationId,
    held.map((h) => h.fileId),
  )
  const copies = await keepReviewCopies(ctx, files)
  return ctx.db.transaction(async (tx) => {
    // Lock order (plan §4): project → application → contact keys → KYC ids → contact → KYC.
    const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
    const app = await loadApplication(tx, ctx, input.id, { lock: true })
    assertWaiting(app, input.expectedVersion)
    const d = await loadDetails(tx, app)
    if (!d) throw new Error('A waiting application has no details')
    await lockContactKeys(tx, ctx.organizationId)
    await lockKycIds(tx, ctx.organizationId)
    const buyer = await becomeBuyer(tx, ctx, d, input.as)
    const b = await loadBuyer(tx, ctx, buyer.id, { lock: 'update' })
    if (b.archivedAt) throw buyerArchivedConflict(b.name)
    const k = await loadKyc(tx, ctx, b.id, { lock: true })
    const kept = keptDocuments(held, copies)
    await recordKeptCopies(tx, ctx, copies, 'kyc_document')
    if (!d.idNumberCiphertext || !d.idNumberKeyId) {
      throw new Error('A waiting application has no sealed ID number')
    }
    const sealed = await resealForContact(
      tx,
      ctx.organizationId,
      app.id,
      { ciphertext: d.idNumberCiphertext, keyId: d.idNumberKeyId },
      b.id,
      { type: d.idType, country: d.idIssuingCountry },
    )
    const kycStatus = await saveKycCore(tx, ctx, b, k, kycChanges(d, b.address), {
      sealed,
      documents: kept,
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
    // The number now lives sealed on the buyer's KYC, the scans as kept KYC files (0047).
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
    await releaseReviewFiles(
      tx,
      ctx.organizationId,
      held.map((h) => h.fileId),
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
    return {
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
  })
}

/** Each held scan's kept copy as the KYC document it becomes (already attached). */
function keptDocuments(
  held: readonly { kind: KycDocumentKind; fileId: string }[],
  copies: readonly KeptReviewCopy[],
): KycDocumentToAdd[] {
  return held.flatMap((h) => {
    const copy = copies.find((c) => c.fromId === h.fileId)
    return copy ? [{ kind: h.kind, fileId: copy.keptId, attached: true }] : []
  })
}

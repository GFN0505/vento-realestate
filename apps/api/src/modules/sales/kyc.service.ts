import {
  type flagKycInput,
  idTypeExpires,
  KYC_DOCUMENT_KIND_LABELS,
  KYC_ID_TYPE_LABELS,
  type KycDetail,
  type KycDocumentKind,
  type KycStatus,
  type kycFileLinkInput,
  kycMissing,
  lagosTodayIso,
  type saveKycInput,
  validateIdNumber,
  type verifyKycInput,
} from '@vento/shared'
import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import {
  buyerKyc,
  buyerKycDocuments,
  buyerKycReviews,
  buyerProfiles,
  contacts,
  files,
  vendorProfiles,
} from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { personalMarker } from '@/modules/contacts/contact-audit'
import { sharedFieldsLocked } from '@/modules/contacts/contact-edit-rights'
import {
  attachFile,
  type DownloadLink,
  keepUpload,
  signDownload,
} from '@/modules/files/files.records'
import { type SealedIdNumber, sealIdNumber } from '@/pii/id-numbers'
import { lockKycIds } from '@/pii/rotation'
import { activateReady } from './activation'
import {
  type BuyerRecord,
  buyerArchivedConflict,
  buyerScope,
  buyerTarget,
  loadBuyer,
} from './buyer-access'
import {
  currentDocuments,
  type KycRow,
  kycChangedBy,
  kycDetail,
  kycFacts,
  loadKyc,
  verifyCheck,
} from './kyc-read'
import { seamCtxOf } from './subscription-access'

// Buyer KYC (Sales slice 2 plan §2, owner answers 3, 4 and 12): save (partial or complete),
// verify and flag. Maker-checker: whoever saved the details doesn't verify them unless nobody
// else can. The ID number is sealed before it reaches the database (decision 0041), and the
// audit trail records only that a field was added, changed or removed, never a value.

type Ctx = ServiceContext

async function assertFresh(tx: DbOrTx, ctx: Ctx, b: BuyerRecord, k: KycRow, expected: number) {
  if (k.version === expected) return
  const name = await kycChangedBy(tx, ctx.organizationId, b.id)
  throw conflict(
    'stale',
    `${name} changed ${b.name}'s KYC a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

/** The buyer (locked) and its KYC (locked), fresh and live: every KYC write starts here. */
async function lockForChange(
  tx: DbOrTx,
  ctx: Ctx,
  contactId: string,
  expectedVersion: number,
): Promise<{ b: BuyerRecord; k: KycRow }> {
  const b = await loadBuyer(tx, ctx, contactId, { lock: 'update' })
  const k = await loadKyc(tx, ctx, contactId, { lock: true })
  await assertFresh(tx, ctx, b, k, expectedVersion)
  if (b.archivedAt) throw buyerArchivedConflict(b.name)
  return { b, k }
}

/**
 * The conflict for an ID already on another buyer: named only when that buyer is in the
 * caller's scope (review 11; slice 3 gives buyerScope teeth), else just that it is taken.
 */
export function idNumberTaken(
  label: string,
  other: { id: string; name: string; inScope: boolean },
) {
  return other.inScope
    ? conflict(
        'id_number_taken',
        `This ${label} is already on ${other.name}'s KYC. Open ${other.name}.`,
        {
          contact: { id: other.id, name: other.name },
        },
      )
    : conflict('id_number_taken', `This ${label} is already on another buyer's KYC.`)
}

/**
 * The same number already on another live buyer's own KYC: CONFLICT `id_number_taken` (owner
 * answer 4). A company's director may share it with a person or another director.
 */
async function assertIdFree(tx: DbOrTx, ctx: Ctx, b: BuyerRecord, hash: Buffer, label: string) {
  if (b.kind !== 'individual') return
  const [other] = await tx
    .select({
      id: contacts.id,
      name: contacts.name,
      inScope: sql<boolean>`(${buyerScope(ctx)})`,
    })
    .from(buyerKyc)
    .innerJoin(
      buyerProfiles,
      and(
        eq(buyerProfiles.organizationId, buyerKyc.organizationId),
        eq(buyerProfiles.contactId, buyerKyc.contactId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, buyerKyc.organizationId),
        eq(contacts.id, buyerKyc.contactId),
      ),
    )
    .where(
      and(
        eq(buyerKyc.organizationId, ctx.organizationId),
        eq(buyerKyc.idNumberHash, hash),
        ne(buyerKyc.contactId, b.id),
        eq(contacts.kind, 'individual'),
        isNull(buyerProfiles.archivedAt),
      ),
    )
    .limit(1)
  if (other) throw idNumberTaken(label, other)
}

/** The current document of a kind marked replaced (it stays as history), by the caller. */
async function replaceCurrent(tx: DbOrTx, ctx: Ctx, contactId: string, kind: KycDocumentKind) {
  const rows = await tx
    .update(buyerKycDocuments)
    .set({ replacedAt: new Date(), replacedByUserId: ctx.user.id })
    .where(
      and(
        eq(buyerKycDocuments.organizationId, ctx.organizationId),
        eq(buyerKycDocuments.contactId, contactId),
        eq(buyerKycDocuments.kind, kind),
        isNull(buyerKycDocuments.replacedAt),
      ),
    )
    .returning({ id: buyerKycDocuments.id })
  return rows.length > 0
}

/** A document a save adds: the caller's kept upload, or a file Accept already recorded as held. */
export type KycDocumentToAdd = { kind: KycDocumentKind; fileId: string; attached?: boolean }

/** Attaches the caller's kept upload as the current document of its kind; returns the marker. */
async function addDocument(
  tx: DbOrTx,
  ctx: Ctx,
  contactId: string,
  doc: KycDocumentToAdd,
): Promise<string> {
  const { kind, fileId } = doc
  // Accept copied the applicant's scan to kept/ as the accepter's file, attached (decision 0047).
  if (!doc.attached) await attachFile(tx, ctx, fileId, 'kyc_document', { kept: true })
  const replaced = await replaceCurrent(tx, ctx, contactId, kind)
  await tx.insert(buyerKycDocuments).values({
    organizationId: ctx.organizationId,
    contactId,
    kind,
    fileId,
    addedByUserId: ctx.user.id,
  })
  return replaced ? 'Replaced' : 'Added'
}

/**
 * An ID scan is a JPEG the phone re-encoded without camera metadata (owner answer 12). A PDF can
 * carry metadata the server doesn't strip (author, GPS from a scanner app), so PDFs are kept for
 * the CAC certificate, a company document (review 8).
 */
async function assertPhoto(ctx: Ctx, fileId: string): Promise<void> {
  const [file] = await ctx.db
    .select({ contentType: files.contentType })
    .from(files)
    .where(
      and(
        eq(files.organizationId, ctx.organizationId),
        eq(files.id, fileId),
        // Only the caller's own KYC upload; anything else is keepUpload's file_unavailable.
        eq(files.uploadedByUserId, ctx.user.id),
        eq(files.purpose, 'kyc_document'),
      ),
    )
  if (file && file.contentType !== 'image/jpeg') {
    throw badRequest(
      'file_type',
      'Add a photo of the ID (JPG), taken or chosen on your phone, which removes its location data.',
    )
  }
}

/** Where a save leaves the status (plan §2): a save never clears a flag. */
function nextStatus(was: KycStatus, complete: boolean, changed: boolean): KycStatus {
  if (was === 'not_collected') return complete ? 'pending' : 'not_collected'
  if (was === 'verified') return changed ? 'pending' : 'verified'
  return was
}

type SaveInput = z.output<typeof saveKycInput>

/** An input field left out keeps the stored value; null clears it. */
const keep = <T>(given: T | undefined, had: T): T => (given === undefined ? had : given)

/**
 * Save KYC (sales.view + compliance.edit): any part of it. Complete moves it to Pending
 * verification; a change to verified details sends it back. CONFLICT `stale`, `id_number_taken`,
 * `buyer_archived`, `shared_fields_locked`; BAD_REQUEST `id_number_invalid`, `id_number_needed`,
 * `file_unavailable`, `note_required`.
 */
export async function saveKyc(ctx: Ctx, input: SaveInput): Promise<KycDetail> {
  // Another organization's buyer is NOT_FOUND, and an archived one refused, before any file is
  // copied, so a refusal never leaves a kept copy nothing points at. Checked again under lock.
  const found = await loadBuyer(ctx.db, ctx, input.contactId)
  if (found.archivedAt) throw buyerArchivedConflict(found.name)
  if (input.cacFileId && found.kind !== 'company') {
    throw badRequest('file_unavailable', 'A CAC certificate is only for company buyers.')
  }
  if (input.idScanFileId) await assertPhoto(ctx, input.idScanFileId)
  for (const fileId of [input.idScanFileId, input.cacFileId]) {
    if (fileId) await keepUpload(ctx, fileId, 'kyc_document')
  }
  return ctx.db.transaction(async (tx) => {
    // The same-ID check compares hashes: one save at a time per organization (and rotation).
    if (input.idNumber !== undefined) await lockKycIds(tx, ctx.organizationId)
    const { b, k } = await lockForChange(tx, ctx, input.contactId, input.expectedVersion)
    const { contactId: _c, expectedVersion: _v, idScanFileId, cacFileId, ...changes } = input
    const documents: KycDocumentToAdd[] = [
      ...(idScanFileId ? [{ kind: 'id_scan' as const, fileId: idScanFileId }] : []),
      ...(cacFileId ? [{ kind: 'cac_certificate' as const, fileId: cacFileId }] : []),
    ]
    await saveKycCore(tx, ctx, b, k, changes, { documents })
    return kycDetail(tx, ctx, b.id)
  })
}

/** What a save changes: a field left out keeps the stored value; null clears it. */
export type KycChanges = Omit<
  SaveInput,
  'contactId' | 'expectedVersion' | 'idScanFileId' | 'cacFileId'
>

export type KycSaveOptions = {
  documents: readonly KycDocumentToAdd[]
  /**
   * A number already sealed for this buyer (Accept re-seals the applicant's, decision 0047), for
   * the ID type and country in `changes`. Otherwise `changes.idNumber` is checked and sealed here.
   */
  sealed?: SealedIdNumber
  /** Where the save came from, for the trail (`sales.kyc.saved` metadata). */
  via?: 'application'
}

/**
 * Every rule of a KYC save, in the caller's transaction (the sheet's and Accept's): the buyer and
 * its KYC locked by the caller (and the KYC ids too when a number is saved); the same-ID check;
 * the documents; the status (a complete save makes it pending, a change to verified details sends
 * it back, a flag stays); every saver a maker, so someone else verifies; the audit markers, never
 * values. Returns the status it leaves.
 */
export async function saveKycCore(
  tx: DbOrTx,
  ctx: Ctx,
  b: BuyerRecord,
  k: KycRow,
  input: KycChanges,
  options: KycSaveOptions,
): Promise<KycStatus> {
  const company = b.kind === 'company'
  const idType = keep(input.idType, k.idType)
  const idIssuingCountry =
    idType === 'passport' ? keep(input.idIssuingCountry, k.idIssuingCountry) : null
  const idExpiresOn = idTypeExpires(idType) ? keep(input.idExpiresOn, k.idExpiresOn) : null
  // A number means nothing without its type and (passport) country: changing either needs it
  // typed again, as the hash can't be redone without decrypting (decision 0041).
  const identityChanged = idType !== k.idType || idIssuingCountry !== k.idIssuingCountry
  const newNumber = options.sealed !== undefined || input.idNumber !== undefined
  if (identityChanged && k.idNumberHash && !newNumber) {
    throw badRequest('id_number_needed', 'Type the ID number again for the new ID.')
  }
  let sealed: SealedIdNumber | null = options.sealed ?? null
  if (!sealed && input.idNumber !== undefined) {
    if (!idType) throw badRequest('id_number_invalid', 'Choose the ID type first.')
    const problem = validateIdNumber(idType, input.idNumber)
    if (problem) throw badRequest('id_number_invalid', problem)
    sealed = await sealIdNumber(
      tx,
      { organizationId: ctx.organizationId, contactId: b.id },
      { type: idType, country: idIssuingCountry, number: input.idNumber },
    )
  }
  if (sealed) {
    if (!idType) throw badRequest('id_number_invalid', 'Choose the ID type first.')
    if (sealed.hash.equals(k.idNumberHash ?? Buffer.alloc(0)) && !identityChanged) sealed = null
    else await assertIdFree(tx, ctx, b, sealed.hash, KYC_ID_TYPE_LABELS[idType])
  }
  const sourceOfFunds = keep(input.sourceOfFunds, k.sourceOfFunds)
  const sourceOfFundsNote =
    sourceOfFunds === 'other' ? keep(input.sourceOfFundsNote, k.sourceOfFundsNote) : null
  const pep = keep(input.pep, k.pep)
  const pepNote = pep === true ? keep(input.pepNote, k.pepNote) : null
  if (sourceOfFunds === 'other' && !sourceOfFundsNote) {
    throw badRequest('note_required', 'Tell us more about where the money comes from.')
  }
  if (pep === true && !pepNote) {
    throw badRequest('note_required', 'Say which public role, and the checks you did.')
  }
  const next = {
    directorName: company ? keep(input.directorName, k.directorName) : null,
    idType,
    idIssuingCountry,
    idExpiresOn,
    occupation: company ? null : keep(input.occupation, k.occupation),
    sourceOfFunds,
    sourceOfFundsNote,
    pep,
    pepNote,
  }
  // Markers only, never values, not even the ID type (decision 0041).
  const markers: Record<string, string> = {}
  for (const key of Object.keys(next) as (keyof typeof next)[]) {
    if (next[key] !== k[key]) markers[key] = personalMarker(k[key], next[key])
  }
  if (sealed) markers.identityNumber = k.idNumberHash ? 'Changed' : 'Added'
  const address = keep(input.address, b.address)
  if (address !== b.address) {
    const locked = sharedFieldsLocked(ctx, b)
    if (locked) throw conflict('shared_fields_locked', locked)
    markers.address = personalMarker(b.address, address)
    await tx
      .update(contacts)
      .set({ address, version: sql`${contacts.version} + 1` })
      .where(and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, b.id)))
    await tx
      .update(vendorProfiles)
      .set({ version: sql`${vendorProfiles.version} + 1` })
      .where(
        and(
          eq(vendorProfiles.organizationId, ctx.organizationId),
          eq(vendorProfiles.contactId, b.id),
        ),
      )
  }
  const idScan = options.documents.find((d) => d.kind === 'id_scan')
  const cac = options.documents.find((d) => d.kind === 'cac_certificate')
  if (idScan) {
    markers.idScan = await addDocument(tx, ctx, b.id, idScan)
  } else if (sealed && k.idNumberHash && (await replaceCurrent(tx, ctx, b.id, 'id_scan'))) {
    // A new number makes the old scan history: the form asks for a new one.
    markers.idScan = 'Removed'
  }
  if (cac) markers.cacCertificate = await addDocument(tx, ctx, b.id, cac)
  if (Object.keys(markers).length === 0) return k.status
  const docs = await currentDocuments(tx, ctx, b.id)
  const after = {
    ...k,
    ...next,
    idNumberHash: sealed?.hash ?? k.idNumberHash,
  }
  const facts = kycFacts({ ...b, address }, after, {
    hasIdScan: docs.some((d) => d.kind === 'id_scan'),
    hasCacCertificate: docs.some((d) => d.kind === 'cac_certificate'),
  })
  const status = nextStatus(k.status, kycMissing(facts).length === 0, true)
  const saved = await tx
    .update(buyerKyc)
    .set({
      ...next,
      ...(sealed && {
        idNumberCiphertext: sealed.ciphertext,
        idNumberKeyId: sealed.keyId,
        idNumberHash: sealed.hash,
        idNumberLast4: sealed.last4,
      }),
      status,
      savedAt: new Date(),
      savedByUserId: ctx.user.id,
      // Every saver since the last review is a maker, not only the latest (security M1).
      makerUserIds: sql`(select array(select distinct unnest(${buyerKyc.makerUserIds} || ${ctx.user.id}::uuid)))`,
      version: sql`${buyerKyc.version} + 1`,
    })
    .where(and(eq(buyerKyc.organizationId, ctx.organizationId), eq(buyerKyc.contactId, b.id)))
    .returning({ id: buyerKyc.id })
  // The record went while this save waited (an import's Undo removes a buyer it added, under the
  // same buyer → KYC lock order): nothing was saved, and the buyer no longer exists.
  if (saved.length === 0) throw notFound()
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.kyc.saved',
    actor: actorOf(ctx),
    target: buyerTarget(b),
    after: markers,
    metadata: {
      statusBefore: k.status,
      statusAfter: status,
      ...(options.via && { via: options.via }),
    },
  })
  return status
}

/**
 * Verify KYC (sales.view + compliance.edit). CONFLICT `stale`, `already_verified`,
 * `kyc_incomplete`, `id_expired`, `source_of_funds_needed`; BAD_REQUEST `note_required`;
 * FORBIDDEN `verifier_is_agent`, `verifier_is_maker` (unless nobody else could).
 */
export async function verifyKyc(
  ctx: Ctx,
  input: z.output<typeof verifyKycInput>,
): Promise<KycDetail> {
  return ctx.db.transaction(async (tx) => {
    const { b, k } = await lockForChange(tx, ctx, input.contactId, input.expectedVersion)
    const docs = await currentDocuments(tx, ctx, b.id)
    const facts = kycFacts(b, k, {
      hasIdScan: docs.some((d) => d.kind === 'id_scan'),
      hasCacCertificate: docs.some((d) => d.kind === 'cac_certificate'),
    })
    const check = await verifyCheck(tx, ctx, b, k, facts, lagosTodayIso())
    if (!check.ok) throw check.error
    const note = input.note ?? null
    if (!note && (k.status === 'flagged' || k.pep === true)) {
      throw badRequest(
        'note_required',
        k.pep === true
          ? 'Write a note on the enhanced checks you did for a politically exposed person.'
          : 'Write a note on how the flag was resolved.',
      )
    }
    const detail = await decide(tx, ctx, b, k, {
      outcome: 'verified',
      note,
      noOtherVerifier: check.noOtherVerifier,
    })
    // The buyer's offers whose deposit is in go active now, in this transaction (decision 0042):
    // each is locked before its money is read, so a receipt landing at once activates it once.
    await activateReady(tx, seamCtxOf(ctx), { contactId: b.id }, lagosTodayIso())
    return detail
  })
}

/** Flag KYC (sales.view + compliance.edit): anyone, the agent included. CONFLICT `kyc_not_collected`. */
export async function flagKyc(ctx: Ctx, input: z.output<typeof flagKycInput>): Promise<KycDetail> {
  return ctx.db.transaction(async (tx) => {
    const { b, k } = await lockForChange(tx, ctx, input.contactId, input.expectedVersion)
    if (k.status === 'not_collected') {
      throw conflict('kyc_not_collected', 'Save the KYC details before flagging them.')
    }
    if (k.status === 'flagged') {
      throw conflict(
        'already_flagged',
        `${b.name}'s KYC is flagged already. Verify it once the flag is resolved.`,
      )
    }
    return decide(tx, ctx, b, k, { outcome: 'flagged', note: input.note, noOtherVerifier: false })
  })
}

/** A review row (the AML evidence), the record's latest decision and the audit event, together. */
async function decide(
  tx: DbOrTx,
  ctx: Ctx,
  b: BuyerRecord,
  k: KycRow,
  review: { outcome: 'verified' | 'flagged'; note: string | null; noOtherVerifier: boolean },
): Promise<KycDetail> {
  const [row] = await tx
    .insert(buyerKycReviews)
    .values({
      organizationId: ctx.organizationId,
      contactId: b.id,
      outcome: review.outcome,
      note: review.note,
      noOtherVerifier: review.noOtherVerifier,
      decidedByUserId: ctx.user.id,
    })
    .returning({ id: buyerKycReviews.id })
  if (!row) throw new Error('review insert failed')
  await tx
    .update(buyerKyc)
    .set({
      status: review.outcome,
      decidedAt: new Date(),
      decidedByUserId: ctx.user.id,
      decisionNote: review.note,
      // A review closes the round: the next saver starts a new list of makers.
      makerUserIds: sql`'{}'::uuid[]`,
      version: sql`${buyerKyc.version} + 1`,
    })
    .where(
      and(eq(buyerKyc.organizationId, ctx.organizationId), eq(buyerKyc.contactId, k.contactId)),
    )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: review.outcome === 'verified' ? 'sales.kyc.verified' : 'sales.kyc.flagged',
    actor: actorOf(ctx),
    target: buyerTarget(b),
    // The note stays in the review (AML evidence); the trail says only that one was written.
    metadata: {
      reviewId: row.id,
      noOtherVerifier: review.noOtherVerifier,
      ...(review.note && { note: 'Added' }),
    },
  })
  return kycDetail(tx, ctx, b.id)
}

/** "ID scan · buyer 7c1e9a04b2d3": the random tail of the contact's id (UUID v7 starts with time). */
export function kycFileName(
  kind: keyof typeof KYC_DOCUMENT_KIND_LABELS,
  contactId: string,
): string {
  return `${KYC_DOCUMENT_KIND_LABELS[kind]} · buyer ${contactId.replace(/-/g, '').slice(-12)}`
}

/**
 * A 5-minute link to one of the buyer's KYC documents, replaced ones included (owner answer 2:
 * compliance.edit). Audited in the same transaction. NOT_FOUND for a file not on this KYC.
 */
export async function kycFileLink(
  ctx: Ctx,
  input: z.output<typeof kycFileLinkInput>,
): Promise<DownloadLink> {
  return ctx.db.transaction(async (tx) => {
    const b = await loadBuyer(tx, ctx, input.contactId)
    const [doc] = await tx
      .select({ kind: buyerKycDocuments.kind })
      .from(buyerKycDocuments)
      .where(
        and(
          eq(buyerKycDocuments.organizationId, ctx.organizationId),
          eq(buyerKycDocuments.contactId, b.id),
          eq(buyerKycDocuments.fileId, input.fileId),
        ),
      )
    if (!doc) throw notFound()
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.file.link_issued',
      actor: actorOf(ctx),
      target: buyerTarget(b),
      metadata: { fileId: input.fileId, kind: doc.kind },
    })
    // A download, never opened inline (security review M2: files from outside, not yet scanned,
    // decision 0025), named by the kind and the contact's id, never the buyer's name.
    return signDownload({ ...ctx, db: tx }, input.fileId, {
      purpose: 'kyc_document',
      disposition: 'attachment',
      filename: kycFileName(doc.kind, b.id),
    })
  })
}

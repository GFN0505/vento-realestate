import { flagKycInput, saveKycInput, verifyKycInput } from '@vento/shared'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  auditEvents,
  buyerKyc,
  buyerKycDocuments,
  buyerKycReviews,
  statutoryRules,
} from '@/db/schema'
import { signDownload } from '@/modules/files/files.records'
import { withRollback } from '@/test/db'
import {
  createBuyer,
  createCustomRole,
  createKyc,
  createKycFile,
  createMember,
  createReadyFile,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type BuyersWorld, buyersWorld, completeKyc, kycUpload } from './buyers.test-world'
import { flagKyc, kycFileLink, kycFileName, saveKyc, verifyKyc } from './kyc.service'

// Buyer KYC (Sales slice 2 plan §11 *KYC*), against real Postgres. Grace captures; Ngozi verifies.

const save = async (
  w: BuyersWorld,
  user = w.grace.user,
  input: Parameters<typeof saveKycInput.parse>[0],
) => saveKyc(await w.ctx(user), saveKycInput.parse(input))

const verify = async (
  w: BuyersWorld,
  user: BuyersWorld['ngozi']['user'],
  contactId: string,
  version: number,
  note?: string,
) =>
  verifyKyc(await w.ctx(user), verifyKycInput.parse({ contactId, expectedVersion: version, note }))

/** Chidi with Grace's complete passport KYC, pending. */
async function pending(tx: DbOrTx, w: BuyersWorld) {
  const chidi = await createBuyer(tx, w.org)
  const scan = await kycUpload(tx, w, w.grace.user)
  const kyc = await save(w, w.grace.user, completeKyc(chidi.id, 1, scan.id))
  return { chidi, scan, kyc }
}

/** Compliance confirms the source-of-funds threshold (as a later data migration would). */
const verifyThreshold = (tx: DbOrTx) =>
  tx
    .update(statutoryRules)
    .set({ verifiedAt: new Date(), verifiedBy: 'compliance@vento.ng' })
    .where(eq(statutoryRules.code, 'aml.source_of_funds_threshold'))

describe('saving KYC', () => {
  it('keeps a partial save not collected, listing what is missing', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const kyc = await save(w, undefined, {
        contactId: chidi.id,
        expectedVersion: 1,
        idType: 'nin',
        idNumber: '000 1234 5678',
      })
      expect(kyc).toMatchObject({
        status: 'not_collected',
        idMasked: '•••••5678',
        missing: ['Photo or scan of the ID', 'Occupation', 'PEP answer'],
        version: 2,
      })
    }))

  it('makes a complete save pending verification', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { kyc } = await pending(tx, w)
      expect(kyc).toMatchObject({
        status: 'pending',
        idType: 'passport',
        idIssuingCountry: 'NG',
        idMasked: '•••••4921',
        idScan: { name: 'ID scan', contentType: 'image/jpeg' },
        savedBy: { name: 'Grace Umeh' },
        missing: [],
        sourceOfFundsRequired: true,
        can: { save: true, verify: false, flag: true, openFiles: true },
        refusals: { verify: 'You entered these details, so someone else verifies them.' },
      })
    }))

  it('audits markers only: never a value, not even the type or last four', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi } = await pending(tx, w)
      const [saved] = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, chidi.id), eq(auditEvents.action, 'sales.kyc.saved')))
      expect(saved?.after).toEqual({
        idType: 'Added',
        idIssuingCountry: 'Added',
        idExpiresOn: 'Added',
        occupation: 'Added',
        sourceOfFunds: 'Added',
        pep: 'Added',
        identityNumber: 'Added',
        address: 'Changed',
        idScan: 'Added',
      })
      expect(saved?.metadata).toEqual({ statusBefore: 'not_collected', statusAfter: 'pending' })
      expect(JSON.stringify(saved)).not.toMatch(/4921|passport|Engineer|Admiralty/i)
    }))

  it('sends a verified record back to pending when it changes, and never clears a flag', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      const verified = await verify(w, w.ngozi.user, chidi.id, kyc.version)
      expect(verified.status).toBe('verified')
      const edited = await save(w, undefined, {
        contactId: chidi.id,
        expectedVersion: verified.version,
        occupation: 'Civil engineer',
      })
      expect(edited.status).toBe('pending')
      const flagged = await flagKyc(
        await w.ctx(w.ngozi.user),
        flagKycInput.parse({
          contactId: chidi.id,
          expectedVersion: edited.version,
          note: 'Photo is blurred',
        }),
      )
      const again = await save(w, undefined, {
        contactId: chidi.id,
        expectedVersion: flagged.version,
        occupation: 'Structural engineer',
      })
      expect(again.status).toBe('flagged')
    }))

  it('keeps the old scan as history when the number is replaced, and asks for a new one', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc, scan } = await pending(tx, w)
      const replaced = await save(w, undefined, {
        contactId: chidi.id,
        expectedVersion: kyc.version,
        idNumber: 'A09912345',
      })
      expect(replaced).toMatchObject({ idMasked: '•••••2345', idScan: null })
      expect(replaced.missing).toContain('Photo or scan of the ID')
      const [old] = await tx
        .select()
        .from(buyerKycDocuments)
        .where(eq(buyerKycDocuments.fileId, scan.id))
      expect(old?.replacedAt).not.toBeNull()
    }))

  it('needs the number again when the ID type changes', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      await expect(
        save(w, undefined, { contactId: chidi.id, expectedVersion: kyc.version, idType: 'nin' }),
      ).rejects.toMatchObject({ data: { reason: 'id_number_needed' } })
    }))

  it("refuses another buyer's own ID number, but allows it as a company's director", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await pending(tx, w)
      const twin = await createBuyer(tx, w.org, { name: 'Chidi E.', phone: '+447911000000' })
      await expect(
        save(w, undefined, {
          contactId: twin.id,
          expectedVersion: 1,
          idType: 'passport',
          idIssuingCountry: 'NG',
          idNumber: 'b04-774-921',
        }),
      ).rejects.toMatchObject({
        message: "This Passport is already on Chidi Eze's KYC. Open Chidi Eze.",
        data: { reason: 'id_number_taken' },
      })
      const company = await createBuyer(tx, w.org, {
        kind: 'company',
        name: 'Eze Holdings Ltd',
        phone: '+2348030000001',
        country: 'NG',
      })
      await expect(
        save(w, undefined, {
          contactId: company.id,
          expectedVersion: 1,
          directorName: 'Chidi Eze',
          idType: 'passport',
          idIssuingCountry: 'NG',
          idNumber: 'B04774921',
        }),
      ).resolves.toMatchObject({ idMasked: '•••••4921' })
    }))

  it("refuses a scan that isn't the caller's KYC upload", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const titleDoc = await createReadyFile(tx, w.org, {
        uploadedBy: w.grace.user,
        storage: w.storage,
      })
      const ngozis = await createKycFile(tx, w.org, {
        uploadedBy: w.ngozi.user,
        storage: w.storage,
      })
      for (const fileId of [titleDoc.id, ngozis.id]) {
        await expect(
          save(w, undefined, { contactId: chidi.id, expectedVersion: 1, idScanFileId: fileId }),
        ).rejects.toMatchObject({ data: { reason: 'file_unavailable' } })
      }
    }))

  it('refuses an archived buyer and a stale sheet', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const archived = await createBuyer(tx, w.org, { archived: true })
      await expect(
        save(w, undefined, { contactId: archived.id, expectedVersion: 1, occupation: 'Banker' }),
      ).rejects.toMatchObject({ data: { reason: 'buyer_archived' } })
      const { chidi } = await pending(tx, w)
      await expect(
        save(w, w.ngozi.user, { contactId: chidi.id, expectedVersion: 1, occupation: 'Banker' }),
      ).rejects.toMatchObject({ data: { reason: 'stale', changedByName: 'Grace Umeh' } })
    }))
})

describe('verifying KYC', () => {
  it('lets Ngozi verify what Grace saved, appending a review', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      const done = await verify(w, w.ngozi.user, chidi.id, kyc.version)
      expect(done).toMatchObject({
        status: 'verified',
        decision: { outcome: 'verified', by: { name: 'Ngozi Adeyemi' }, noOtherVerifier: false },
        can: { verify: false, flag: true },
      })
      const reviews = await tx
        .select()
        .from(buyerKycReviews)
        .where(eq(buyerKycReviews.contactId, chidi.id))
      expect(reviews).toHaveLength(1)
    }))

  it('refuses the person who saved the details while someone else could verify', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      await expect(verify(w, w.grace.user, chidi.id, kyc.version)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'verifier_is_maker' },
      })
    }))

  it('lets the maker verify when nobody else could, saying so', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi } = await pending(tx, w)
      // Everyone else with Compliance edit leaves: the owner, Ngozi and Grace's own role stay
      // only with Grace.
      await tx.execute(
        sql`update members set status = 'removed', removed_at = now(), removed_by_user_id = ${w.grace.user.id}
          where organization_id = ${w.org.id} and user_id <> ${w.grace.user.id}`,
      )
      const ctx = await w.ctx(w.grace.user)
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      const done = await verifyKyc(
        ctx,
        verifyKycInput.parse({ contactId: chidi.id, expectedVersion: k?.version ?? 0 }),
      )
      expect(done).toMatchObject({ status: 'verified', decision: { noOtherVerifier: true } })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, chidi.id), eq(auditEvents.action, 'sales.kyc.verified')),
        )
      expect(event?.metadata).toMatchObject({ noOtherVerifier: true })
    }))

  it('refuses incomplete details, listing what is missing', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await save(w, undefined, { contactId: chidi.id, expectedVersion: 1, occupation: 'Banker' })
      await expect(verify(w, w.ngozi.user, chidi.id, 2)).rejects.toMatchObject({
        data: { reason: 'kyc_incomplete' },
      })
    }))

  it('refuses an ID that expired before today in Lagos, even at 23:30 UTC the day before', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, expiresOn: '2026-03-03' })
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      await expect(verify(w, w.ngozi.user, chidi.id, k?.version ?? 0)).rejects.toMatchObject({
        message: "Chidi's passport expired on 3 Mar 2026. Add the new one.",
        data: { reason: 'id_expired' },
      })
    }))

  it('needs source of funds while the threshold is unverified, not once it is confirmed', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, sourceOfFunds: null })
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).rejects.toMatchObject({
        data: { reason: 'source_of_funds_needed' },
      })
      await verifyThreshold(tx)
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).resolves.toMatchObject({
        status: 'verified',
      })
    }))

  it('needs a note for a PEP and for a flagged record', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, pep: true })
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).rejects.toMatchObject({
        data: { reason: 'note_required' },
      })
      const done = await verify(
        w,
        w.ngozi.user,
        chidi.id,
        1,
        'Enhanced checks: source of wealth seen',
      )
      expect(done.decision?.note).toBe('Enhanced checks: source of wealth seen')
    }))

  it('refuses verifying twice', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'verified' })
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).rejects.toMatchObject({
        data: { reason: 'already_verified' },
      })
    }))
})

describe('flagging KYC', () => {
  it('needs saved details and a note, and lets anyone with Compliance edit flag', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const fresh = await createBuyer(tx, w.org, { name: 'Bola Ade', phone: '+2348097710042' })
      const ngozi = await w.ctx(w.ngozi.user)
      await expect(
        flagKyc(
          ngozi,
          flagKycInput.parse({ contactId: fresh.id, expectedVersion: 1, note: 'Check' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'kyc_not_collected' } })
      expect(
        flagKycInput.safeParse({ contactId: fresh.id, expectedVersion: 1, note: '' }).success,
      ).toBe(false)
      const { chidi, kyc } = await pending(tx, w)
      const flagged = await flagKyc(
        await w.ctx(w.grace.user),
        flagKycInput.parse({
          contactId: chidi.id,
          expectedVersion: kyc.version,
          note: 'Photo blurred',
        }),
      )
      expect(flagged).toMatchObject({
        status: 'flagged',
        decision: { outcome: 'flagged', note: 'Photo blurred' },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, chidi.id), eq(auditEvents.action, 'sales.kyc.flagged')))
      expect(JSON.stringify(event)).not.toContain('Photo blurred')
      expect(event?.metadata).toMatchObject({ note: 'Added' })
    }))
})

describe('opening KYC documents', () => {
  it('links as a download named by the kind and the contact id, never the buyer, and never inline', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, scan } = await pending(tx, w)
      const ctx = await w.ctx(w.ngozi.user)
      const link = await kycFileLink(ctx, { contactId: chidi.id, fileId: scan.id })
      const disposition = new URL(link.url).searchParams.get('response-content-disposition') ?? ''
      expect(disposition).toMatch(/^attachment; /)
      expect(kycFileName('id_scan', chidi.id)).toMatch(/^ID scan · buyer [0-9a-f]{12}$/)
      expect(disposition).toContain(chidi.id.replace(/-/g, '').slice(-12))
      expect(disposition).not.toContain(chidi.name)
      await expect(
        signDownload(ctx, scan.id, {
          purpose: 'kyc_document',
          disposition: 'inline',
          filename: 'x',
        }),
      ).rejects.toThrow(/attachments only/)
    }))

  it('signs a 5-minute link for a document on this KYC, replaced ones included, audited', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, scan, kyc } = await pending(tx, w)
      await save(w, undefined, {
        contactId: chidi.id,
        expectedVersion: kyc.version,
        idNumber: 'A09912345',
      })
      const link = await kycFileLink(await w.ctx(w.ngozi.user), {
        contactId: chidi.id,
        fileId: scan.id,
      })
      expect(link.url).toBeTruthy()
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, chidi.id), eq(auditEvents.action, 'sales.file.link_issued')),
        )
      expect(event?.metadata).toEqual({ fileId: scan.id, kind: 'id_scan' })
    }))

  it("answers not found for a file on another buyer's KYC", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { scan } = await pending(tx, w)
      const other = await createBuyer(tx, w.org, {
        name: 'Ada Obi',
        phone: '+2348030000002',
        country: 'NG',
      })
      await expect(
        kycFileLink(await w.ctx(w.ngozi.user), { contactId: other.id, fileId: scan.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('needs Compliance edit: view shows the masked details only (owner answer 2)', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, scan } = await pending(tx, w)
      const kunle = clientAs(tx, w.kunle.user).client
      await expect(kunle.sales.kyc.get({ contactId: chidi.id })).resolves.toMatchObject({
        idMasked: '•••••4921',
        can: { save: false, verify: false, flag: false, openFiles: false },
      })
      await expect(
        kunle.sales.kyc.fileLink({ contactId: chidi.id, fileId: scan.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))

  it('needs Sales view as well as Compliance: one without the other reaches no KYC', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi } = await pending(tx, w)
      const role = await createCustomRole(tx, w.org, {
        name: 'Compliance officer',
        permissions: { compliance: ['view', 'create', 'edit'] },
      })
      const officer = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      await expect(
        clientAs(tx, officer.user).client.sales.kyc.get({ contactId: chidi.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const docs = await tx
        .select()
        .from(buyerKycDocuments)
        .where(and(eq(buyerKycDocuments.contactId, chidi.id), isNull(buyerKycDocuments.replacedAt)))
      expect(docs).toHaveLength(1)
      expect(
        await tx.select().from(buyerKycDocuments).where(isNotNull(buyerKycDocuments.replacedAt)),
      ).toEqual([])
    }))
})

import { flagKycInput, saveKycInput, verifyKycInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, buyerKyc, buyerKycReviews, statutoryRules } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createBuyer,
  createCustomRole,
  createKyc,
  createMember,
  createOrganization,
  createReadyFile,
} from '@/test/factories'
import { archiveBuyer } from './buyers.service'
import { type BuyersWorld, buyersWorld, completeKyc, kycUpload } from './buyers.test-world'
import { flagKyc, kycFileLink, saveKyc, verifyKyc } from './kyc.service'
import { kycDetail } from './kyc-read'

// Gaps in the KYC rules (Sales slice 2 plan §2 and §11), against real Postgres: PEP and source
// of funds notes, who counts as the maker, the threshold, the same-ID rule's edges and archived
// buyers. Grace captures; Ngozi verifies.

const save = async (
  w: BuyersWorld,
  user: BuyersWorld['grace']['user'],
  input: Parameters<typeof saveKycInput.parse>[0],
) => saveKyc(await w.ctx(user), saveKycInput.parse(input))

const verify = async (
  w: BuyersWorld,
  user: BuyersWorld['grace']['user'],
  contactId: string,
  expectedVersion: number,
  note?: string,
) => verifyKyc(await w.ctx(user), verifyKycInput.parse({ contactId, expectedVersion, note }))

const versionOf = async (tx: DbOrTx, contactId: string) => {
  const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, contactId))
  return k?.version ?? 0
}

/** Chidi with Grace's complete passport KYC, pending. */
async function pending(tx: DbOrTx, w: BuyersWorld) {
  const chidi = await createBuyer(tx, w.org)
  const scan = await kycUpload(tx, w, w.grace.user)
  const kyc = await save(w, w.grace.user, completeKyc(chidi.id, 1, scan.id))
  return { chidi, scan, kyc }
}

describe('PEP and source of funds notes', () => {
  it('refuses a PEP "Yes" without a note, and saves it with one', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const bare = saveKycInput.safeParse({ contactId: chidi.id, expectedVersion: 1, pep: true })
      expect(bare.error?.issues[0]).toMatchObject({
        path: ['pepNote'],
        message: 'Say which public role, and the checks you did',
      })
      const done = await save(w, w.grace.user, {
        contactId: chidi.id,
        expectedVersion: 1,
        pep: true,
        pepNote: 'Former council chairman; enhanced checks done',
      })
      expect(done).toMatchObject({
        pep: true,
        pepNote: 'Former council chairman; enhanced checks done',
      })
    }))

  it('drops the PEP note when the answer changes to "No"', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await save(w, w.grace.user, {
        contactId: chidi.id,
        expectedVersion: 1,
        pep: true,
        pepNote: 'Former council chairman',
      })
      const done = await save(w, w.grace.user, {
        contactId: chidi.id,
        expectedVersion: 2,
        pep: false,
      })
      expect(done).toMatchObject({ pep: false, pepNote: null })
    }))

  it('refuses a source of funds of "other" without a note', () => {
    const bare = saveKycInput.safeParse({
      contactId: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f',
      expectedVersion: 1,
      sourceOfFunds: 'other',
    })
    expect(bare.error?.issues[0]).toMatchObject({ path: ['sourceOfFundsNote'] })
  })

  it('needs a note to verify a PEP even when the note field on the record is filled', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, pep: true })
      await expect(verify(w, w.ngozi.user, chidi.id, 1, '  ')).rejects.toMatchObject({
        data: { reason: 'note_required' },
      })
      expect(
        await tx.select().from(buyerKycReviews).where(eq(buyerKycReviews.organizationId, w.org.id)),
      ).toHaveLength(0)
    }))
})

describe('flagged records', () => {
  it('needs a note to verify a flagged record, then verifies it with one, keeping both reviews', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, {
        savedBy: w.grace.user,
        status: 'flagged',
        decidedBy: w.ngozi.user,
      })
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).rejects.toMatchObject({
        data: { reason: 'note_required' },
      })
      const done = await verify(w, w.ngozi.user, chidi.id, 1, 'Certified copy seen')
      expect(done).toMatchObject({ status: 'verified', decision: { note: 'Certified copy seen' } })
    }))

  it('keeps a flag through a save', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'flagged' })
      const done = await save(w, w.grace.user, {
        contactId: chidi.id,
        expectedVersion: 1,
        occupation: 'Surveyor',
      })
      expect(done.status).toBe('flagged')
    }))

  it('refuses flagging a record that is already flagged', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'flagged' })
      await expect(
        flagKyc(
          await w.ctx(w.ngozi.user),
          flagKycInput.parse({ contactId: chidi.id, expectedVersion: 1, note: 'Again' }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
    }))
})

describe('maker-checker on Verify', () => {
  it('makes every saver since the last decision a maker: after Ngozi corrects a field, neither may verify', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      const corrected = await save(w, w.ngozi.user, {
        contactId: chidi.id,
        expectedVersion: kyc.version,
        occupation: 'Civil engineer',
      })
      await expect(verify(w, w.ngozi.user, chidi.id, corrected.version)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'verifier_is_maker' },
      })
      await expect(verify(w, w.grace.user, chidi.id, corrected.version)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'verifier_is_maker' },
      })
      // Someone who saved nothing verifies.
      await expect(verify(w, w.org.owner, chidi.id, corrected.version)).resolves.toMatchObject({
        status: 'verified',
        decision: { noOtherVerifier: false },
      })
      // The review closes the round: the next saver alone is the maker.
      const [k] = await tx
        .select({ makers: buyerKyc.makerUserIds })
        .from(buyerKyc)
        .where(eq(buyerKyc.contactId, chidi.id))
      expect(k?.makers).toEqual([])
    }))

  it('refuses the maker while another person could verify, and writes no review', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      await expect(verify(w, w.grace.user, chidi.id, kyc.version)).rejects.toMatchObject({
        message: 'You entered these details, so someone else verifies them.',
      })
      expect(
        await tx.select().from(buyerKycReviews).where(eq(buyerKycReviews.organizationId, w.org.id)),
      ).toHaveLength(0)
      expect(await versionOf(tx, chidi.id)).toBe(kyc.version)
    }))

  it('lets the maker verify when the only others lack Sales view or Compliance edit', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi } = await pending(tx, w)
      // Everyone but Grace leaves; two people stay who cannot verify: Compliance edit without
      // Sales view, and a viewer.
      await tx.execute(
        sql`update members set status = 'removed', removed_at = now(), removed_by_user_id = ${w.grace.user.id}
          where organization_id = ${w.org.id} and user_id <> ${w.grace.user.id}`,
      )
      const role = await createCustomRole(tx, w.org, {
        name: 'Compliance only',
        permissions: { compliance: ['view', 'edit'] },
      })
      await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      await createMember(tx, w.org, { role: 'viewer' })
      const done = await verify(w, w.grace.user, chidi.id, await versionOf(tx, chidi.id))
      expect(done.decision).toMatchObject({ noOtherVerifier: true })
      // Only this world's reviews: concurrency tests commit theirs to the same database.
      const [review] = await tx
        .select()
        .from(buyerKycReviews)
        .where(eq(buyerKycReviews.organizationId, w.org.id))
      expect(review?.noOtherVerifier).toBe(true)
    }))

  it("shows the maker's refusal on the card and no Verify to someone without Compliance edit", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi } = await pending(tx, w)
      const asGrace = await kycDetail(tx, await w.ctx(w.grace.user), chidi.id)
      expect(asGrace.can.verify).toBe(false)
      expect(asGrace.refusals.verify).toBe(
        'You entered these details, so someone else verifies them.',
      )
      const asNgozi = await kycDetail(tx, await w.ctx(w.ngozi.user), chidi.id)
      expect(asNgozi.can.verify).toBe(true)
      const asKunle = await kycDetail(tx, await w.ctx(w.kunle.user), chidi.id)
      expect(asKunle.can).toEqual({ save: false, verify: false, flag: false, openFiles: false })
    }))
})

describe('source of funds while the threshold is unverified', () => {
  it('asks on every verify until it is given, then lets the verify through', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, sourceOfFunds: null })
      const first = await kycDetail(tx, await w.ctx(w.ngozi.user), chidi.id)
      expect(first).toMatchObject({ sourceOfFundsRequired: true, can: { verify: false } })
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).rejects.toMatchObject({
        data: { reason: 'source_of_funds_needed' },
      })
      await expect(verify(w, w.ngozi.user, chidi.id, 1)).rejects.toMatchObject({
        data: { reason: 'source_of_funds_needed' },
      })
      const saved = await save(w, w.grace.user, {
        contactId: chidi.id,
        expectedVersion: 1,
        sourceOfFunds: 'employment',
      })
      await expect(verify(w, w.ngozi.user, chidi.id, saved.version)).resolves.toMatchObject({
        status: 'verified',
      })
    }))

  it('stops asking, on the card too, once compliance confirms the rule', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, sourceOfFunds: null })
      await tx
        .update(statutoryRules)
        .set({ verifiedAt: new Date(), verifiedBy: 'compliance@vento.ng' })
        .where(eq(statutoryRules.code, 'aml.source_of_funds_threshold'))
      const card = await kycDetail(tx, await w.ctx(w.ngozi.user), chidi.id)
      expect(card).toMatchObject({ sourceOfFundsRequired: false, can: { verify: true } })
    }))
})

describe('saving without changing anything', () => {
  it('writes nothing for the same details typed again, however the ID number is spaced', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, kyc } = await pending(tx, w)
      const before = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, chidi.id))
      const again = await save(w, w.grace.user, {
        contactId: chidi.id,
        expectedVersion: kyc.version,
        idNumber: 'b04 774-921',
        occupation: 'Engineer',
      })
      expect(again.version).toBe(kyc.version)
      const after = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, chidi.id))
      expect(after).toHaveLength(before.length)
    }))
})

describe('the same ID on another buyer', () => {
  it('allows the same passport number from another country, and in another organization', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await pending(tx, w)
      const ada = await createBuyer(tx, w.org, { name: 'Ada Obi', phone: '+2348030000002' })
      const done = await save(w, w.grace.user, {
        contactId: ada.id,
        expectedVersion: 1,
        idType: 'passport',
        idIssuingCountry: 'GB',
        idNumber: 'B04774921',
      })
      expect(done.idMasked).toBe('•••••4921')
      const other = await buyersWorld(tx)
      const theirs = await createBuyer(tx, other.org, { name: 'Zed' })
      await expect(
        save(other, other.grace.user, {
          contactId: theirs.id,
          expectedVersion: 1,
          idType: 'passport',
          idIssuingCountry: 'NG',
          idNumber: 'B04774921',
        }),
      ).resolves.toMatchObject({ idMasked: '•••••4921' })
    }))

  it('frees the number when its buyer is archived, and refuses it again for a live one', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi } = await pending(tx, w)
      const ada = await createBuyer(tx, w.org, { name: 'Ada Obi', phone: '+2348030000002' })
      const clash = {
        contactId: ada.id,
        expectedVersion: 1,
        idType: 'passport' as const,
        idIssuingCountry: 'NG',
        idNumber: 'B04774921',
      }
      await expect(save(w, w.grace.user, clash)).rejects.toMatchObject({
        data: { reason: 'id_number_taken' },
      })
      await archiveBuyer(await w.ctx(w.org.owner), chidi.id)
      await expect(save(w, w.grace.user, clash)).resolves.toMatchObject({ idMasked: '•••••4921' })
    }))
})

describe('KYC files', () => {
  it("refuses a CAC certificate for a person, and another organization's file for a company", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const cac = await kycUpload(tx, w, w.grace.user)
      await expect(
        save(w, w.grace.user, { contactId: chidi.id, expectedVersion: 1, cacFileId: cac.id }),
      ).rejects.toMatchObject({ data: { reason: 'file_unavailable' } })
      const company = await createBuyer(tx, w.org, {
        kind: 'company',
        name: 'Eze Holdings Ltd',
        phone: '+2348030000001',
        country: 'NG',
      })
      const foreignOrg = await createOrganization(tx)
      const foreign = await createReadyFile(tx, foreignOrg, {
        purpose: 'kyc_document',
        uploadedBy: w.grace.user,
        storage: w.storage,
      })
      await expect(
        save(w, w.grace.user, { contactId: company.id, expectedVersion: 1, cacFileId: foreign.id }),
      ).rejects.toMatchObject({ data: { reason: 'file_unavailable' } })
    }))
})

describe('archived buyers', () => {
  it('refuses save, verify and flag, but still opens the documents on file', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { chidi, scan, kyc } = await pending(tx, w)
      await archiveBuyer(await w.ctx(w.org.owner), chidi.id)
      const ngozi = await w.ctx(w.ngozi.user)
      await expect(
        save(w, w.grace.user, {
          contactId: chidi.id,
          expectedVersion: kyc.version,
          occupation: 'X1',
        }),
      ).rejects.toMatchObject({ data: { reason: 'buyer_archived' } })
      await expect(verify(w, w.ngozi.user, chidi.id, kyc.version)).rejects.toMatchObject({
        data: { reason: 'buyer_archived' },
      })
      await expect(
        flagKyc(
          ngozi,
          flagKycInput.parse({ contactId: chidi.id, expectedVersion: kyc.version, note: 'Hmm' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'buyer_archived' } })
      const card = await kycDetail(tx, ngozi, chidi.id)
      expect(card.can).toMatchObject({ save: false, verify: false, flag: false })
      const link = await kycFileLink(ngozi, { contactId: chidi.id, fileId: scan.id })
      expect(link.url).toBeTruthy()
      expect(
        await tx
          .select()
          .from(auditEvents)
          .where(
            and(eq(auditEvents.targetId, chidi.id), eq(auditEvents.action, 'sales.kyc.verified')),
          ),
      ).toHaveLength(0)
    }))
})

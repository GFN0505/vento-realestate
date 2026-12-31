import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  auditEvents,
  buyerKyc,
  buyerKycDocuments,
  contacts,
  files,
  salesApplicationDetails,
  salesApplications,
  units,
} from '@/db/schema'
import { sweepFiles } from '@/modules/files/sweep'
import { applicationIdRef } from '@/pii/application-ids'
import { idHash, openIdNumber } from '@/pii/id-numbers'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { openValue } from '@/pii/sealed-values'
import { ADAEZE, NIN, type PublicWorld, publicWorld } from '@/public/application.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createBuyer,
  createCustomRole,
  createKyc,
  createMember,
  createOrganization,
  createVendor,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { verifyKyc } from '../kyc.service'
import { acceptApplication } from './accept'
import { declineApplication } from './decline'
import { getApplication } from './review-read'

// Accept (plan §4, §12 "Review and accept"; decision 0047): through the real public submit, so
// the ID number is sealed for the application and the photo held under review/ in the bucket.

const ctxOf = (w: PublicWorld, user: TestUser) => contextFor(w.tx, user, w.org, w.storage)

/** Adaeze submits through the public form; the review's version for Accept. */
async function submitted(w: PublicWorld) {
  expect((await w.post()).status).toBe(303)
  const detail = await getApplication(await ctxOf(w, w.grace.user), w.sent.application.id)
  return { id: detail.id, expectedVersion: detail.version }
}

async function details(tx: DbOrTx, applicationId: string) {
  const [d] = await tx
    .select()
    .from(salesApplicationDetails)
    .where(eq(salesApplicationDetails.applicationId, applicationId))
  return d
}

describe('Accept as a new buyer', () => {
  it('makes a buyer with KYC pending, the scan kept as the accepter’s and the ID re-sealed', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const held = await details(tx, app.id)
      const reviewId = held?.idScanFileId ?? ''
      const unitsBefore = await tx.select().from(units).where(eq(units.organizationId, w.org.id))
      const grace = await ctxOf(w, w.grace.user)
      const done = await acceptApplication(grace, { ...app, as: { mode: 'new' } })
      expect(done).toMatchObject({ name: 'Adaeze Okonkwo', kycStatus: 'pending', interest: null })
      const [c] = await tx.select().from(contacts).where(eq(contacts.id, done.contactId))
      expect(c).toMatchObject({
        roles: ['buyer'],
        phone: '+447911123456',
        email: 'adaeze@example.com',
        country: 'GB',
        address: '22 Stanmore Road, London',
        timeZone: 'Europe/London',
      })
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, done.contactId))
      expect(k).toMatchObject({ status: 'pending', idType: 'nin', idNumberLast4: '6789' })
      expect(k?.makerUserIds).toEqual([w.grace.user.id])
      if (!k?.idNumberCiphertext || !k.idNumberKeyId) throw new Error('not sealed')
      const ref = { organizationId: w.org.id, contactId: done.contactId }
      expect(
        await openIdNumber(tx, ref, { ciphertext: k.idNumberCiphertext, keyId: k.idNumberKeyId }),
      ).toBe(NIN)
      const hash = await idHash(tx, w.org.id, { type: 'nin', country: null, number: NIN })
      expect(k.idNumberHash?.equals(hash)).toBe(true)
      // The scan: a new kept kyc_document, uploaded by Grace; the review copy released.
      const [doc] = await tx
        .select({ file: files })
        .from(buyerKycDocuments)
        .innerJoin(files, eq(files.id, buyerKycDocuments.fileId))
        .where(eq(buyerKycDocuments.contactId, done.contactId))
      expect(doc?.file).toMatchObject({
        purpose: 'kyc_document',
        uploadedByUserId: w.grace.user.id,
        objectKey: `kept/org/${w.org.id}/${doc?.file.id}`,
        status: 'ready',
      })
      expect(doc?.file.copiedFromFileId).toBe(reviewId)
      // Exactly one kept copy, the one the row names.
      expect(w.storage.keysUnder('kept/')).toEqual([doc?.file.objectKey])
      const [review] = await tx.select().from(files).where(eq(files.id, reviewId))
      expect(review).toMatchObject({ status: 'deleting', originalName: 'released' })
      // The application: accepted, its sealed number and file ids cleared, the last four kept.
      const [row] = await tx
        .select()
        .from(salesApplications)
        .where(eq(salesApplications.id, app.id))
      expect(row).toMatchObject({ status: 'accepted', contactId: done.contactId })
      expect(await details(tx, app.id)).toMatchObject({
        idNumberCiphertext: null,
        idNumberKeyId: null,
        idNumberHash: null,
        idScanFileId: null,
        idNumberLast4: '6789',
      })
      // Nothing sold: every unit as it was.
      expect(await tx.select().from(units).where(eq(units.organizationId, w.org.id))).toEqual(
        unitsBefore,
      )
    }))

  it('counts the accepter as a maker, so someone else verifies', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'new' },
      })
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, done.contactId))
      const verify = { contactId: done.contactId, expectedVersion: k?.version ?? 0 }
      await expect(verifyKyc(await ctxOf(w, w.grace.user), verify)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'verifier_is_maker' },
      })
      const verified = await verifyKyc(await ctxOf(w, w.olumide.user), verify)
      expect(verified.status).toBe('verified')
    }))

  it('audits who decided and how, with no applicant values', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'new' },
      })
      const events = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, w.org.id))
      const by = (action: string) => events.find((e) => e.action === action)?.metadata
      expect(by('sales.application.accepted')).toMatchObject({
        mode: 'new',
        contactId: done.contactId,
      })
      expect(by('sales.buyer.created')).toMatchObject({ via: 'application' })
      expect(by('sales.kyc.saved')).toMatchObject({ via: 'application', statusAfter: 'pending' })
      expect(JSON.stringify(events)).not.toContain(NIN)
    }))

  it('refuses a number already on another person’s KYC: Use them, or decline', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze', phone: '+2348030000001' })
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, idType: 'nin', number: NIN })
      const app = await submitted(w)
      const grace = await ctxOf(w, w.grace.user)
      const review = await getApplication(grace, app.id)
      expect(review.matches).toEqual([
        expect.objectContaining({ id: chidi.id, matchedOn: ['id'], canCreateAnyway: false }),
      ])
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        {
          code: 'CONFLICT',
          message: "This NIN is already on Chidi Eze's KYC. Use Chidi Eze, or decline.",
          data: { reason: 'id_number_taken', contact: { id: chidi.id } },
        },
      )
      // Nothing was written, and Use Chidi Eze works.
      expect(
        await tx
          .select()
          .from(contacts)
          .where(and(eq(contacts.organizationId, w.org.id), eq(contacts.name, 'Adaeze Okonkwo'))),
      ).toHaveLength(0)
      const done = await acceptApplication(grace, {
        ...app,
        as: { mode: 'existing', contactId: chidi.id },
      })
      expect(done).toMatchObject({ contactId: chidi.id, name: 'Chidi Eze' })
    }))

  it('asks again on a phone or email match, and takes an override that names it', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      const app = await submitted(w)
      const grace = await ctxOf(w, w.grace.user)
      const review = await getApplication(grace, app.id)
      expect(review.matches).toEqual([
        expect.objectContaining({ id: chidi.id, matchedOn: ['phone'], canCreateAnyway: true }),
      ])
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        { code: 'CONFLICT', data: { reason: 'possible_duplicate' } },
      )
      const done = await acceptApplication(grace, {
        ...app,
        as: {
          mode: 'new',
          duplicateOverride: { reason: 'A different person: her sister', contactIds: [chidi.id] },
        },
      })
      expect(done.contactId).not.toBe(chidi.id)
    }))
})

describe('Accept for a country with several time zones', () => {
  it('asks for the zone, then makes a buyer in the one chosen', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const fields = {
        ...ADAEZE,
        phoneCode: '1',
        phone: '212 555 0147',
        country: 'US',
        address: '350 5th Avenue, New York',
      }
      expect((await w.post({ fields })).status).toBe(303)
      const grace = await ctxOf(w, w.grace.user)
      const detail = await getApplication(grace, w.sent.application.id)
      const app = { id: detail.id, expectedVersion: detail.version }
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        { code: 'BAD_REQUEST', data: { reason: 'time_zone_needed' } },
      )
      const done = await acceptApplication(grace, {
        ...app,
        as: { mode: 'new', timeZone: 'America/New_York' },
      })
      const [c] = await tx.select().from(contacts).where(eq(contacts.id, done.contactId))
      expect(c).toMatchObject({ country: 'US', timeZone: 'America/New_York' })
    }))
})

describe('Accept for an existing contact', () => {
  it('fills only KYC blanks on a verified buyer with the same ID, and re-opens it for the new scan', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze', email: 'chidi@example.com' })
      await createKyc(tx, w.org, chidi, {
        savedBy: w.grace.user,
        status: 'verified',
        idType: 'nin',
        number: NIN,
        sourceOfFunds: null,
      })
      const [before] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'existing', contactId: chidi.id },
      })
      expect(done.kycStatus).toBe('pending')
      const [c] = await tx.select().from(contacts).where(eq(contacts.id, chidi.id))
      expect(c).toMatchObject({ name: 'Chidi Eze', email: 'chidi@example.com', roles: ['buyer'] })
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      // Kept: occupation and the sealed number. Filled: the blank source of funds.
      expect(k).toMatchObject({
        idType: 'nin',
        idNumberLast4: '6789',
        occupation: 'Engineer',
        sourceOfFunds: 'employment',
      })
      expect(k?.idNumberCiphertext).toEqual(before?.idNumberCiphertext)
      expect(k?.makerUserIds).toEqual([w.grace.user.id])
    }))

  it('keeps a flag', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      await createKyc(tx, w.org, chidi, {
        savedBy: w.grace.user,
        status: 'flagged',
        idType: 'nin',
        number: NIN,
      })
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'existing', contactId: chidi.id },
      })
      expect(done.kycStatus).toBe('flagged')
    }))

  it('never undoes a public-office declaration on the KYC', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      await createKyc(tx, w.org, chidi, {
        savedBy: w.grace.user,
        idType: 'nin',
        number: NIN,
        pep: true,
      })
      // Adaeze's form says "no" to public office.
      const app = await submitted(w)
      await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'existing', contactId: chidi.id },
      })
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      expect(k).toMatchObject({
        pep: true,
        pepNote: 'Former local government chairman; enhanced checks done',
      })
    }))

  it('refuses an ID that differs from the one on the buyer’s KYC, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'verified' })
      const [before] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      const app = await submitted(w)
      await expect(
        acceptApplication(await ctxOf(w, w.grace.user), {
          ...app,
          as: { mode: 'existing', contactId: chidi.id },
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: "This ID differs from Chidi Eze's KYC. Open Chidi Eze to change it.",
        data: { reason: 'id_differs', contact: { id: chidi.id } },
      })
      const [after] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      expect(after).toEqual(before)
      expect(w.storage.keysUnder('kept/')).toEqual([])
    }))

  it('adds the buyer role to another contact and fills only its blanks', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const vendor = await createVendor(tx, w.org, {
        name: 'Adaeze O. (tiler)',
        kind: 'individual',
        roles: ['vendor'],
      })
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.olumide.user), {
        ...app,
        as: { mode: 'existing', contactId: vendor.id },
      })
      expect(done.kycStatus).toBe('pending')
      const [c] = await tx.select().from(contacts).where(eq(contacts.id, vendor.id))
      expect(c).toMatchObject({
        name: 'Adaeze O. (tiler)',
        roles: ['vendor', 'buyer'],
        phone: '+447911123456',
        email: 'adaeze@example.com',
        country: 'GB',
        address: '22 Stanmore Road, London',
      })
    }))

  it('refuses an archived buyer, a company for a person, and another organization’s contact', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const archived = await createBuyer(tx, w.org, { name: 'Chidi Eze', archived: true })
      const firm = await createBuyer(tx, w.org, {
        name: 'Eze Holdings Ltd',
        kind: 'company',
        phone: '+2348030000002',
        rcNumber: '1234567',
      })
      const app = await submitted(w)
      const grace = await ctxOf(w, w.grace.user)
      const as = (contactId: string) => ({ ...app, as: { mode: 'existing' as const, contactId } })
      await expect(acceptApplication(grace, as(archived.id))).rejects.toMatchObject({
        data: { reason: 'buyer_archived' },
      })
      await expect(acceptApplication(grace, as(firm.id))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'kind_mismatch' },
      })
      // Not a buyer yet: refused before the role, the phone or an RC number is written.
      const supplier = await createVendor(tx, w.org, {
        name: 'Eze Tiles Ltd',
        kind: 'company',
        roles: ['vendor'],
      })
      await expect(acceptApplication(grace, as(supplier.id))).rejects.toMatchObject({
        data: { reason: 'kind_mismatch' },
      })
      const elsewhere = await createOrganization(tx)
      const other = await createBuyer(tx, elsewhere, { name: 'Nobody Here' })
      await expect(acceptApplication(grace, as(other.id))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('Accept refuses', () => {
  it('without Compliance edit', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        name: 'Sales (no KYC)',
        permissions: { sales: ['view', 'create', 'edit'] },
      })
      const ada = await createMember(tx, w.org, { role: 'sales', roleId: role.id })
      const app = await submitted(w)
      await expect(
        acceptApplication(await ctxOf(w, ada.user), { ...app, as: { mode: 'new' } }),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: 'Only people who handle KYC can accept applications.',
        data: { reason: 'compliance_needed' },
      })
    }))

  it('an old version, and one decided already', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const grace = await ctxOf(w, w.grace.user)
      await expect(
        acceptApplication(grace, {
          ...app,
          expectedVersion: app.expectedVersion - 1,
          as: { mode: 'new' },
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      await declineApplication(grace, { ...app, reason: 'not_a_fit', note: null })
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        { data: { reason: 'not_submitted' } },
      )
      // Nothing was copied to kept/ for a refusal found before the copy.
      const kept = await tx
        .select({ id: files.id })
        .from(files)
        .where(and(eq(files.organizationId, w.org.id), eq(files.purpose, 'kyc_document')))
      expect(kept).toHaveLength(0)
    }))
})

/** Every kept/ object has its files row (kept/ can't be deleted: nothing may be orphaned). */
async function keptWithoutRow(w: PublicWorld): Promise<string[]> {
  const rows = await w.tx
    .select({ key: files.objectKey })
    .from(files)
    .where(eq(files.organizationId, w.org.id))
  const known = new Set(rows.map((r) => r.key))
  return w.storage.keysUnder('kept/').filter((k) => !known.has(k))
}

describe('kept/ is written only for an Accept that committed', () => {
  it('leaves nothing under kept/ after any refusal, and one copy per scan after the Accept', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      const archived = await createBuyer(tx, w.org, {
        name: 'Old Buyer',
        phone: '+2348030000009',
        archived: true,
      })
      const firm = await createBuyer(tx, w.org, {
        name: 'Eze Holdings Ltd',
        kind: 'company',
        phone: '+2348030000002',
        rcNumber: '1234567',
      })
      const holder = await createBuyer(tx, w.org, { name: 'Emeka Obi', phone: '+2348030000003' })
      await createKyc(tx, w.org, holder, { savedBy: w.grace.user, idType: 'nin', number: NIN })
      const elsewhere = await createBuyer(tx, await createOrganization(tx), { name: 'Nobody' })
      const app = await submitted(w)
      const grace = await ctxOf(w, w.grace.user)
      const existing = (contactId: string) => ({ mode: 'existing' as const, contactId })
      const refusals: [string, Parameters<typeof acceptApplication>[1]][] = [
        ['id_number_taken', { ...app, as: { mode: 'new' } }],
        ['stale', { ...app, expectedVersion: app.expectedVersion - 1, as: { mode: 'new' } }],
        ['buyer_archived', { ...app, as: existing(archived.id) }],
        ['kind_mismatch', { ...app, as: existing(firm.id) }],
        ['id_differs', { ...app, as: existing(chidi.id) }],
        ['not_found', { ...app, as: existing(elsewhere.id) }],
      ]
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user })
      for (const [name, input] of refusals) {
        await expect(acceptApplication(grace, input), name).rejects.toBeDefined()
        expect(w.storage.keysUnder('kept/'), name).toEqual([])
      }
      // The Accept that stands (Use Emeka Obi, the ID holder), then a double click.
      await acceptApplication(grace, { ...app, as: existing(holder.id) })
      await expect(
        acceptApplication(grace, { ...app, as: existing(holder.id) }),
      ).rejects.toMatchObject({ data: { reason: 'not_submitted' } })
      // One copy: the applicant's scan (the factory's KYC files have no bytes in this bucket).
      expect(w.storage.keysUnder('kept/')).toHaveLength(1)
      expect(await keptWithoutRow(w)).toEqual([])
    }))

  it('a refused possible duplicate, then the override, keeps exactly one copy', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      const app = await submitted(w)
      const grace = await ctxOf(w, w.grace.user)
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        { data: { reason: 'possible_duplicate' } },
      )
      expect(w.storage.keysUnder('kept/')).toEqual([])
      await acceptApplication(grace, {
        ...app,
        as: { mode: 'new', duplicateOverride: { reason: 'Her sister', contactIds: [chidi.id] } },
      })
      expect(w.storage.keysUnder('kept/')).toHaveLength(1)
      expect(await keptWithoutRow(w)).toEqual([])
    }))

  it('a copy the bucket refused after commit is finished by the files sweep', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const reviewId = (await details(tx, app.id))?.idScanFileId ?? ''
      vi.spyOn(w.storage, 'copyObject').mockRejectedValueOnce(new Error('bucket down'))
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'new' },
      })
      // The Accept stands; the copy waits, and the scan is still held.
      expect(done.kycStatus).toBe('pending')
      const [copy] = await tx.select().from(files).where(eq(files.copiedFromFileId, reviewId))
      expect(copy?.status).toBe('copying')
      expect(w.storage.keysUnder('kept/')).toEqual([])
      const [held] = await tx.select().from(files).where(eq(files.id, reviewId))
      expect(held?.status).toBe('ready')
      // At least: the concurrency tests commit application files for real, and the sweep is
      // across organizations. This one's rows are checked below.
      const swept = await sweepFiles(tx, w.storage, new Date())
      expect(swept.copiesSettled).toBeGreaterThanOrEqual(1)
      const [after] = await tx
        .select()
        .from(files)
        .where(eq(files.id, copy?.id ?? ''))
      expect(after?.status).toBe('ready')
      expect(w.storage.keysUnder('kept/')).toEqual([after?.objectKey])
      expect(await tx.select().from(files).where(eq(files.id, reviewId))).toEqual([])
      // Again: nothing more for this one.
      await sweepFiles(tx, w.storage, new Date())
      expect(w.storage.keysUnder('kept/')).toEqual([after?.objectKey])
    }))

  it('serves the kept scan as a download only, even on the KYC sheet', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'new' },
      })
      const [doc] = await tx
        .select({ fileId: buyerKycDocuments.fileId })
        .from(buyerKycDocuments)
        .where(eq(buyerKycDocuments.contactId, done.contactId))
      const { client } = clientAs(tx, w.olumide.user, { storage: w.storage })
      const link = await client.sales.kyc.fileLink({
        contactId: done.contactId,
        fileId: doc?.fileId ?? '',
      })
      const disposition = new URL(link.url).searchParams.get('response-content-disposition')
      expect(disposition).toMatch(/^attachment;/)
    }))
})

describe('key rotation (decision 0047)', () => {
  it('re-seals a waiting application, and Accept still finds the same ID afterwards', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze', phone: '+2348030000001' })
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, idType: 'nin', number: NIN })
      const app = await submitted(w)
      const before = await details(tx, app.id)
      const rotated = await rotateDataKey(tx, w.org.id, keyring())
      // Chidi's KYC and the application's copy.
      expect(rotated).toEqual({
        kyc: 1,
        applications: 1,
        vendorTaxIds: 0,
        integrationSecrets: 0,
        paymentLinks: 0,
      })
      const after = await details(tx, app.id)
      if (!after?.idNumberCiphertext || !after.idNumberKeyId) throw new Error('not sealed')
      expect(after.idNumberKeyId).not.toBe(before?.idNumberKeyId)
      expect(after.idNumberLast4).toBe('6789')
      const sealed = { ciphertext: after.idNumberCiphertext, keyId: after.idNumberKeyId }
      expect(await openValue(tx, applicationIdRef(w.org.id, app.id), sealed)).toBe(NIN)
      const grace = await ctxOf(w, w.grace.user)
      expect((await getApplication(grace, app.id)).matches).toEqual([
        expect.objectContaining({ id: chidi.id, matchedOn: ['id'] }),
      ])
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        { data: { reason: 'id_number_taken' } },
      )
    }))

  it('re-seals a declined application not yet erased too', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      await declineApplication(await ctxOf(w, w.grace.user), { ...app, reason: 'not_a_fit' })
      const before = await details(tx, app.id)
      expect(await rotateDataKey(tx, w.org.id, keyring())).toEqual({
        kyc: 0,
        applications: 1,
        vendorTaxIds: 0,
        integrationSecrets: 0,
        paymentLinks: 0,
      })
      expect((await details(tx, app.id))?.idNumberKeyId).not.toBe(before?.idNumberKeyId)
    }))
})

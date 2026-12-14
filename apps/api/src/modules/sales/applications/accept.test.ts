import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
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
import { applicationIdRef } from '@/pii/application-ids'
import { idHash, openIdNumber } from '@/pii/id-numbers'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { openValue } from '@/pii/sealed-values'
import { NIN, type PublicWorld, publicWorld } from '@/public/application.test-world'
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
      expect(w.storage.hasObject(doc?.file.objectKey ?? '')).toBe(true)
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
        await tx.select().from(contacts).where(eq(contacts.name, 'Adaeze Okonkwo')),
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

describe('Accept for an existing contact', () => {
  it('re-opens a verified KYC whose details change; the contact keeps its own values', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze', email: 'chidi@example.com' })
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'verified' })
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'existing', contactId: chidi.id },
      })
      expect(done.kycStatus).toBe('pending')
      const [c] = await tx.select().from(contacts).where(eq(contacts.id, chidi.id))
      expect(c).toMatchObject({ name: 'Chidi Eze', email: 'chidi@example.com', roles: ['buyer'] })
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      expect(k).toMatchObject({ idType: 'nin', idNumberLast4: '6789', occupation: 'Architect' })
      expect(k?.makerUserIds).toEqual([w.grace.user.id])
    }))

  it('keeps a flag', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'flagged' })
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'existing', contactId: chidi.id },
      })
      expect(done.kycStatus).toBe('flagged')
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
      expect(rotated).toEqual({ reencrypted: 2 })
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
      expect(await rotateDataKey(tx, w.org.id, keyring())).toEqual({ reencrypted: 1 })
      expect((await details(tx, app.id))?.idNumberKeyId).not.toBe(before?.idNumberKeyId)
    }))
})

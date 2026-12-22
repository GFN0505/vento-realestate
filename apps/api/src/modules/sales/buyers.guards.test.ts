import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  buyerKyc,
  buyerKycDocuments,
  buyerKycReviews,
  buyerProfiles,
  contacts,
  organizationDataKeys,
} from '@/db/schema'
import { type GuardName, isCheckViolation, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  createBuyer,
  createKyc,
  createOrganization,
  createReadyFile,
  createVendor,
} from '@/test/factories'

// Every guard in 0050 and every check in 0049 (plan §11 *Guards*), straight at the tables: the
// services check first, so these catch a race or a forgotten path.

/** The error of a write in a savepoint, so the test's transaction carries on. */
const attempt = (tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) =>
  tx
    .transaction(async (inner) => write(inner))
    .then(
      () => null,
      (e: unknown) => e,
    )

const expectGuard = async (
  tx: DbOrTx,
  name: GuardName,
  write: (inner: DbOrTx) => Promise<unknown>,
) => expect(isGuardViolation(await attempt(tx, write), name), name).toBe(true)

const expectCheck = async (tx: DbOrTx, name: string, write: (inner: DbOrTx) => Promise<unknown>) =>
  expect(isCheckViolation(await attempt(tx, write), name), name).toBe(true)

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const other = await createOrganization(tx)
  const chidi = await createBuyer(tx, org)
  await createKyc(tx, org, chidi, { savedBy: org.owner })
  return { org, other, chidi }
}

const kycOf = (id: string) => eq(buyerKyc.contactId, id)

describe('buyer guards (0050)', () => {
  it('never deletes or moves a buyer profile or its KYC', () =>
    withRollback(async (tx) => {
      const { org, other, chidi } = await world(tx)
      await expectGuard(tx, 'buyer_profiles_never_deleted', (t) =>
        t.delete(buyerProfiles).where(eq(buyerProfiles.contactId, chidi.id)),
      )
      await expectGuard(tx, 'buyer_profiles_never_deleted', (t) =>
        t
          .update(buyerProfiles)
          .set({ createdByUserId: other.owner.id })
          .where(eq(buyerProfiles.contactId, chidi.id)),
      )
      await expectGuard(tx, 'buyer_kyc_never_deleted', (t) =>
        t.delete(buyerKyc).where(kycOf(chidi.id)),
      )
      await expectGuard(tx, 'buyer_kyc_never_deleted', (t) =>
        t.update(buyerKyc).set({ organizationId: other.id }).where(kycOf(chidi.id)),
      )
      expect(org.id).not.toBe(other.id)
    }))

  it('links the buyer role and profile both ways', () =>
    withRollback(async (tx) => {
      const { org, chidi } = await world(tx)
      const bua = await createVendor(tx, org, { phone: '0803 000 4101' })
      await tx.update(contacts).set({ country: 'NG' }).where(eq(contacts.id, bua.id))
      await expectGuard(tx, 'contacts_roles_kept', (t) =>
        t
          .insert(buyerProfiles)
          .values({ organizationId: org.id, contactId: bua.id, createdByUserId: org.owner.id }),
      )
      await expectGuard(tx, 'contacts_roles_kept', (t) =>
        t
          .update(contacts)
          .set({ roles: ['vendor'] })
          .where(eq(contacts.id, chidi.id)),
      )
    }))

  it('keeps a buyer reachable: a phone and a country', () =>
    withRollback(async (tx) => {
      const { org, chidi } = await world(tx)
      await expectGuard(tx, 'contacts_buyer_identity', (t) =>
        t.update(contacts).set({ phone: null }).where(eq(contacts.id, chidi.id)),
      )
      await expectGuard(tx, 'contacts_buyer_identity', (t) =>
        t.update(contacts).set({ country: null, timeZone: null }).where(eq(contacts.id, chidi.id)),
      )
      const bua = await createVendor(tx, org, { roles: ['vendor'] })
      await tx
        .update(contacts)
        .set({ roles: ['vendor', 'buyer'] })
        .where(eq(contacts.id, bua.id))
      await expectGuard(tx, 'contacts_buyer_identity', (t) =>
        t
          .insert(buyerProfiles)
          .values({ organizationId: org.id, contactId: bua.id, createdByUserId: org.owner.id }),
      )
    }))

  it('keeps documents as added, marked replaced once, and only KYC uploads', () =>
    withRollback(async (tx) => {
      const { org, chidi } = await world(tx)
      const [doc] = await tx
        .select()
        .from(buyerKycDocuments)
        .where(eq(buyerKycDocuments.contactId, chidi.id))
      const id = doc?.id ?? ''
      await expectGuard(tx, 'buyer_kyc_documents_append_only', (t) =>
        t.delete(buyerKycDocuments).where(eq(buyerKycDocuments.id, id)),
      )
      await tx
        .update(buyerKycDocuments)
        .set({ replacedAt: new Date(), replacedByUserId: org.owner.id })
        .where(eq(buyerKycDocuments.id, id))
      await expectGuard(tx, 'buyer_kyc_documents_append_only', (t) =>
        t
          .update(buyerKycDocuments)
          .set({ replacedAt: new Date(0) })
          .where(eq(buyerKycDocuments.id, id)),
      )
      const titleDoc = await createReadyFile(tx, org, { uploadedBy: org.owner, attached: true })
      await expectGuard(tx, 'buyer_kyc_documents_purpose', (t) =>
        t.insert(buyerKycDocuments).values({
          organizationId: org.id,
          contactId: chidi.id,
          kind: 'id_scan',
          fileId: titleDoc.id,
          addedByUserId: org.owner.id,
        }),
      )
    }))

  it('never changes or removes a review', () =>
    withRollback(async (tx) => {
      const { org, chidi } = await world(tx)
      const [review] = await tx
        .insert(buyerKycReviews)
        .values({
          organizationId: org.id,
          contactId: chidi.id,
          outcome: 'flagged',
          note: 'Blurred',
          decidedByUserId: org.owner.id,
        })
        .returning()
      const id = review?.id ?? ''
      await expectGuard(tx, 'buyer_kyc_reviews_append_only', (t) =>
        t.update(buyerKycReviews).set({ note: 'Fine' }).where(eq(buyerKycReviews.id, id)),
      )
      await expectGuard(tx, 'buyer_kyc_reviews_append_only', (t) =>
        t.delete(buyerKycReviews).where(eq(buyerKycReviews.id, id)),
      )
      await expectCheck(tx, 'buyer_kyc_reviews_flag_note', (t) =>
        t.insert(buyerKycReviews).values({
          organizationId: org.id,
          contactId: chidi.id,
          outcome: 'flagged',
          decidedByUserId: org.owner.id,
        }),
      )
    }))

  it('moves KYC only as the machine allows', () =>
    withRollback(async (tx) => {
      const { org, chidi } = await world(tx)
      const decided = { decidedAt: new Date(), decidedByUserId: org.owner.id }
      await expectGuard(tx, 'buyer_kyc_status_moves', (t) =>
        t.update(buyerKyc).set({ status: 'not_collected' }).where(kycOf(chidi.id)),
      )
      await tx
        .update(buyerKyc)
        .set({ status: 'flagged', ...decided })
        .where(kycOf(chidi.id))
      await expectGuard(tx, 'buyer_kyc_status_moves', (t) =>
        t.update(buyerKyc).set({ status: 'pending' }).where(kycOf(chidi.id)),
      )
      await tx.update(buyerKyc).set({ status: 'verified' }).where(kycOf(chidi.id))
      await tx.update(buyerKyc).set({ status: 'pending' }).where(kycOf(chidi.id))
      const bola = await createBuyer(tx, org, { name: 'Bola Ade', phone: '+2348097710042' })
      await expectGuard(tx, 'buyer_kyc_status_moves', (t) =>
        t
          .update(buyerKyc)
          .set({ status: 'verified', ...decided })
          .where(kycOf(bola.id)),
      )
    }))

  it('keeps data keys: only a rewrap with its KEK, or active to retired', () =>
    withRollback(async (tx) => {
      const { org } = await world(tx)
      const where = eq(organizationDataKeys.organizationId, org.id)
      await expectGuard(tx, 'organization_data_keys_kept', (t) =>
        t.delete(organizationDataKeys).where(where),
      )
      await expectGuard(tx, 'organization_data_keys_kept', (t) =>
        t
          .update(organizationDataKeys)
          .set({ wrappedKey: Buffer.alloc(60) })
          .where(where),
      )
      await expectGuard(tx, 'organization_data_keys_kept', (t) =>
        t.update(organizationDataKeys).set({ kekId: 'k7' }).where(where),
      )
      await tx
        .update(organizationDataKeys)
        .set({ status: 'retired', retiredAt: new Date() })
        .where(where)
      await expectGuard(tx, 'organization_data_keys_kept', (t) =>
        t.update(organizationDataKeys).set({ status: 'active', retiredAt: null }).where(where),
      )
    }))

  it('refuses TRUNCATE on the five new tables', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      for (const table of [
        'buyer_profiles',
        'buyer_kyc',
        'buyer_kyc_documents',
        'buyer_kyc_reviews',
        'organization_data_keys',
      ]) {
        expect(guarded, table).toContain(table)
      }
    }))
})

describe('KYC checks (0049)', () => {
  it('keeps the ID columns all or none, passports with a country, expiry only where it applies', () =>
    withRollback(async (tx) => {
      const { chidi } = await world(tx)
      await expectCheck(tx, 'buyer_kyc_id_number_together', (t) =>
        t.update(buyerKyc).set({ idNumberLast4: null }).where(kycOf(chidi.id)),
      )
      await expectCheck(tx, 'buyer_kyc_issuing_country', (t) =>
        t.update(buyerKyc).set({ idType: 'nin', idExpiresOn: null }).where(kycOf(chidi.id)),
      )
      await expectCheck(tx, 'buyer_kyc_expiry', (t) =>
        t.update(buyerKyc).set({ idType: 'nin', idIssuingCountry: null }).where(kycOf(chidi.id)),
      )
      await expectCheck(tx, 'buyer_kyc_pep_note', (t) =>
        t.update(buyerKyc).set({ pep: true }).where(kycOf(chidi.id)),
      )
      await expectCheck(tx, 'buyer_kyc_source_of_funds_note', (t) =>
        t.update(buyerKyc).set({ sourceOfFunds: 'other' }).where(kycOf(chidi.id)),
      )
      await expectCheck(tx, 'buyer_kyc_hash_length', (t) =>
        t
          .update(buyerKyc)
          .set({ idNumberHash: Buffer.alloc(31) })
          .where(kycOf(chidi.id)),
      )
      await expectCheck(tx, 'buyer_kyc_collected', (t) =>
        t
          .update(buyerKyc)
          .set({ pep: null })
          .where(and(kycOf(chidi.id), sql`true`)),
      )
    }))

  it('checks contact country, city and time zone shapes', () =>
    withRollback(async (tx) => {
      const { chidi } = await world(tx)
      await expectCheck(tx, 'contacts_country_format', (t) =>
        t.update(contacts).set({ country: 'gb' }).where(eq(contacts.id, chidi.id)),
      )
      await expectCheck(tx, 'contacts_time_zone_format', (t) =>
        t
          .update(contacts)
          .set({ timeZone: 'Europe/London; drop' })
          .where(eq(contacts.id, chidi.id)),
      )
      await expectCheck(tx, 'contacts_city_length', (t) =>
        t.update(contacts).set({ city: '' }).where(eq(contacts.id, chidi.id)),
      )
    }))
})

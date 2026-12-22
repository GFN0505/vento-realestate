import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { contacts, materialRates, vendorProfiles, vendorRegistrations } from '@/db/schema'
import {
  type GuardName,
  isForeignKeyViolation,
  isGuardViolation,
  isUniqueViolation,
} from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  createMaterial,
  createOrganization,
  createRate,
  createReadyFile,
  createRegistration,
  createVendor,
} from '@/test/factories'

// The 0040/0041 checks and triggers: contacts, vendors and registrations hold even against a
// write that skips the services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

async function setup(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const bua = await createVendor(tx, org, { rcNumber: 'RC 1234567' })
  const coren = await createRegistration(tx, org, bua, { expiresOn: '2027-06-30' })
  return { org, bua, coren }
}

describe('contacts and vendor guards', () => {
  it('never deletes a contact or a vendor profile, nor moves them', () =>
    withRollback(async (tx) => {
      const { org, bua } = await setup(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await refused(tx, 'contacts_never_deleted', (i) =>
        i.delete(contacts).where(eq(contacts.id, bua.id)),
      )
      await refused(tx, 'contacts_never_deleted', (i) =>
        i.update(contacts).set({ organizationId: other.id }).where(eq(contacts.id, bua.id)),
      )
      await refused(tx, 'vendor_profiles_never_deleted', (i) =>
        i.delete(vendorProfiles).where(eq(vendorProfiles.id, bua.profile.id)),
      )
      const second = await createVendor(tx, org, { name: 'Second Ltd' })
      await refused(tx, 'vendor_profiles_never_deleted', (i) =>
        i
          .update(vendorProfiles)
          .set({ contactId: second.id })
          .where(eq(vendorProfiles.id, bua.profile.id)),
      )
    }))

  it('keeps the vendor or contractor role while a vendor profile exists', () =>
    withRollback(async (tx) => {
      const { org, bua } = await setup(tx)
      // Swapping vendor for contractor is fine; dropping both isn't (the guard runs before the
      // roles check, so it answers first).
      await tx
        .update(contacts)
        .set({ roles: ['contractor'] })
        .where(eq(contacts.id, bua.id))
      const [kept] = await tx.select().from(contacts).where(eq(contacts.id, bua.id))
      expect(kept?.roles).toEqual(['contractor'])
      const plain = await createVendor(tx, org, { name: 'Plain Ltd' })
      await refused(tx, 'contacts_roles_kept', (i) =>
        i.execute(
          sql`update contacts set roles = array_remove(roles, 'vendor') where id = ${plain.id}`,
        ),
      )
    }))

  it('keeps a registration as added: only removed once, never edited or deleted', () =>
    withRollback(async (tx) => {
      const { org, coren } = await setup(tx)
      await refused(tx, 'vendor_registrations_append_only', (i) =>
        i
          .update(vendorRegistrations)
          .set({ expiresOn: '2030-01-01' })
          .where(eq(vendorRegistrations.id, coren.id)),
      )
      await refused(tx, 'vendor_registrations_append_only', (i) =>
        i.delete(vendorRegistrations).where(eq(vendorRegistrations.id, coren.id)),
      )
      const removal = {
        removedAt: new Date(),
        removedByUserId: org.owner.id,
        removedReason: 'Wrong certificate',
      }
      await tx.update(vendorRegistrations).set(removal).where(eq(vendorRegistrations.id, coren.id))
      await refused(tx, 'vendor_registrations_append_only', (i) =>
        i
          .update(vendorRegistrations)
          .set({ removedReason: 'Another reason' })
          .where(eq(vendorRegistrations.id, coren.id)),
      )
    }))

  it('takes only a vendor certificate upload as a certificate, and each file once', () =>
    withRollback(async (tx) => {
      const { org, bua, coren } = await setup(tx)
      const titleDoc = await createReadyFile(tx, org, { uploadedBy: org.owner, attached: true })
      const row = {
        organizationId: org.id,
        contactId: bua.id,
        body: 'corbon' as const,
        number: 'CB-0001',
        expiresOn: '2027-01-01',
        addedByUserId: org.owner.id,
      }
      await refused(tx, 'vendor_registrations_purpose', (i) =>
        i.insert(vendorRegistrations).values({ ...row, certificateFileId: titleDoc.id }),
      )
      const twice = await attempt(tx, (i) =>
        i
          .insert(vendorRegistrations)
          .values({ ...row, certificateFileId: coren.certificateFileId }),
      )
      expect(isUniqueViolation(twice, 'vendor_registrations_certificate_unique')).toBe(true)
    }))

  it('keeps one live RC number per organization, any case', () =>
    withRollback(async (tx) => {
      const { org } = await setup(tx)
      const dup = await attempt(tx, (i) =>
        createVendor(i, org, { name: 'Copycat Ltd', rcNumber: 'rc 1234567' }),
      )
      expect(isUniqueViolation(dup, 'contacts_org_rc_unique')).toBe(true)
    }))

  it('links a typed quote to its vendor once, and never moves the link', () =>
    withRollback(async (tx) => {
      const { org, bua } = await setup(tx)
      const cement = await createMaterial(tx, org)
      const rate = await createRate(tx, org, cement, { supplierName: 'BUA Distributors Ltd' })
      await tx.update(materialRates).set({ vendorId: bua.id }).where(eq(materialRates.id, rate.id))
      const other = await createVendor(tx, org, { name: 'Other Cement Ltd' })
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ vendorId: other.id }).where(eq(materialRates.id, rate.id)),
      )
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ vendorId: null }).where(eq(materialRates.id, rate.id)),
      )
    }))

  it('links a quote only to the vendor whose name it carries', () =>
    withRollback(async (tx) => {
      const { org, bua } = await setup(tx)
      const cement = await createMaterial(tx, org)
      const typed = await createRate(tx, org, cement, { supplierName: 'Okafor Cement Depot' })
      await refused(tx, 'material_rates_append_only', (i) =>
        i.update(materialRates).set({ vendorId: bua.id }).where(eq(materialRates.id, typed.id)),
      )
      // Case doesn't matter.
      const shouted = await createRate(tx, org, cement, { supplierName: 'BUA DISTRIBUTORS LTD' })
      await tx
        .update(materialRates)
        .set({ vendorId: bua.id })
        .where(eq(materialRates.id, shouted.id))
    }))

  it('keeps no TIN on a person, even by a raw write', () =>
    withRollback(async (tx) => {
      const { org } = await setup(tx)
      const failed = (await attempt(tx, (i) =>
        createVendor(i, org, { name: 'Ade Bello', kind: 'individual', tin: '12345678-0001' }),
      )) as { cause?: { constraint?: string } }
      expect(failed?.cause?.constraint ?? (failed as { constraint?: string }).constraint).toBe(
        'contacts_tin_company_only',
      )
    }))

  it('refuses TRUNCATE on the three new tables', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      expect(guarded).toEqual(
        expect.arrayContaining(['contacts', 'vendor_profiles', 'vendor_registrations']),
      )
    }))

  it('never links a quote to a vendor of another organization', () =>
    withRollback(async (tx) => {
      const { org } = await setup(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const foreign = await createVendor(tx, other, { name: 'Foreign Cement Ltd' })
      const rate = await createRate(tx, org, await createMaterial(tx, org), {
        supplierName: 'Foreign Cement Ltd',
      })
      const failed = await attempt(tx, (i) =>
        i.update(materialRates).set({ vendorId: foreign.id }).where(eq(materialRates.id, rate.id)),
      )
      expect(isForeignKeyViolation(failed)).toBe(true)
    }))

  it('never rewrites a removed registration’s removal, nor its other columns', () =>
    withRollback(async (tx) => {
      const { org, bua } = await setup(tx)
      const removed = await createRegistration(tx, org, bua, {
        number: 'R.00002',
        removedReason: 'Wrong certificate',
      })
      for (const change of [
        { removedAt: null },
        { removedReason: 'A different reason' },
        { removedByUserId: null },
        { number: 'R.99999' },
      ]) {
        await refused(tx, 'vendor_registrations_append_only', (i) =>
          i.update(vendorRegistrations).set(change).where(eq(vendorRegistrations.id, removed.id)),
        )
      }
    }))
})

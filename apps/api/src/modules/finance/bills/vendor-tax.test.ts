import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { isGuardViolation } from '@/lib/errors'
import { openIdNumber } from '@/pii/id-numbers'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { withRollback } from '@/test/db'
import { createOrganization, createVendor } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Vendor tax details (Finance slice 8 plan §5, decision 0081): a person's NIN or Tax ID is sealed
// under the organization's data key (field `tin`), shown as its form and last 4, never returned,
// never in the audit trail, and re-sealed when the key rotates.

const T = { timeout: 60_000 }
/** A planted 13-digit Tax ID; no response, audit row or error may carry it. */
const PLANTED = '7391002640417'

async function sealedRow(tx: DbOrTx, org: string, vendor: string) {
  const r = await tx.execute<{
    ciphertext: Buffer | null
    keyId: string | null
    hash: Buffer | null
    last4: string | null
    form: string | null
  }>(sql`select tax_id_ciphertext as ciphertext, tax_id_key_id as "keyId",
      tax_id_hash as hash, tax_id_last4 as last4, tax_id_form::text as form
    from vendor_profiles where organization_id = ${org} and contact_id = ${vendor}`)
  return r.rows[0]
}

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const ade = await createVendor(tx, org, {
    name: 'Ade Okafor',
    kind: 'individual',
    roles: ['vendor', 'contractor'],
    vatRegistered: false,
  })
  const bua = await createVendor(tx, org, { name: 'BUA Distributors Ltd', tin: '20417765-0001' })
  const tax = clientAs(tx, org.owner).client.finance.vendorTax
  return { org, ade, bua, tax }
}

describe('vendor tax details', () => {
  it('seals a person’s Tax ID, shows only its last 4 and keeps it out of the audit trail', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const before = await w.tax.get({ vendorId: w.ade.id })
      expect(before).toMatchObject({
        kind: 'individual',
        resident: true,
        state: null,
        smallBusiness: false,
        taxId: null,
        version: 1,
      })
      const after = await w.tax.update({
        vendorId: w.ade.id,
        version: 1,
        resident: true,
        state: 'Lagos',
        smallBusiness: false,
        taxId: { action: 'set', form: 'tax_id', number: '7391-0026-40417' },
      })
      expect(after).toMatchObject({ state: 'Lagos', taxId: { form: 'tax_id', last4: '0417' } })
      expect(after.version).toBe(2)
      expect(JSON.stringify(after)).not.toContain(PLANTED)
      const row = await sealedRow(tx, w.org.id, w.ade.id)
      expect(row).toMatchObject({ last4: '0417', form: 'tax_id' })
      expect(row?.ciphertext?.includes(Buffer.from(PLANTED))).toBe(false)
      const ref = { organizationId: w.org.id, contactId: w.ade.id }
      const sealed = { ciphertext: row?.ciphertext ?? Buffer.alloc(0), keyId: row?.keyId ?? '' }
      expect(await openIdNumber(tx, ref, sealed, keyring(), 'tin')).toBe(PLANTED)
      // Bound to its field: it won't open as a KYC ID number.
      await expect(openIdNumber(tx, ref, sealed)).rejects.toThrow()
      const audit = await tx.execute<{ row: unknown }>(sql`select to_jsonb(a) as row
        from audit_events a where organization_id = ${w.org.id}
        and action = 'finance.vendor_tax.updated'`)
      expect(audit.rows).toHaveLength(1)
      expect(JSON.stringify(audit.rows)).not.toContain(PLANTED)
      expect(JSON.stringify(audit.rows)).not.toContain('0417')
      expect(audit.rows[0]?.row).toMatchObject({
        metadata: { taxIdChange: 'Added', form: 'Tax ID' },
      })
    }),
  )

  it('checks the number without repeating it, and removes it', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const base = {
        vendorId: w.ade.id,
        resident: true,
        state: 'Oyo' as const,
        smallBusiness: false,
      }
      const short = await w.tax
        .update({ ...base, version: 1, taxId: { action: 'set', form: 'nin', number: '739100264' } })
        .catch((e: unknown) => e)
      expect(short).toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'tax_id_format' },
        message: 'A NIN has 11 digits. This one has 9.',
      })
      expect(JSON.stringify(short)).not.toContain('739100264')
      await w.tax.update({
        ...base,
        version: 1,
        taxId: { action: 'set', form: 'nin', number: '12345678901' },
      })
      const removed = await w.tax.update({ ...base, version: 2, taxId: { action: 'remove' } })
      expect(removed.taxId).toBeNull()
      expect(await sealedRow(tx, w.org.id, w.ade.id)).toMatchObject({
        ciphertext: null,
        keyId: null,
        hash: null,
        last4: null,
        form: null,
      })
    }),
  )

  it(
    'asks for the state of a resident person with a tax ID, refuses a company’s tax ID and a stale version',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await world(tx)
        const keep = { action: 'keep' } as const
        // A resident person with a tax ID needs a state (plan §6), because state WHT goes there.
        await expect(
          w.tax.update({
            vendorId: w.ade.id,
            version: 1,
            resident: true,
            state: null,
            smallBusiness: false,
            taxId: { action: 'set', form: 'nin', number: '12345678901' },
          }),
        ).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          data: { reason: 'state_required' },
          message: 'Pick the state this person lives in.',
        })
        // A non-resident needs no state.
        await w.tax.update({
          vendorId: w.ade.id,
          version: 1,
          resident: false,
          state: null,
          smallBusiness: false,
          taxId: keep,
        })
        await expect(
          w.tax.update({
            vendorId: w.bua.id,
            version: 1,
            resident: true,
            state: null,
            smallBusiness: false,
            taxId: { action: 'set', form: 'tax_id', number: PLANTED },
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'tax_id_not_for_company' } })
        expect(await w.tax.get({ vendorId: w.bua.id })).toMatchObject({
          taxId: { form: 'company_tin', last4: '0001' },
        })
        await expect(
          w.tax.update({
            vendorId: w.ade.id,
            version: 1,
            resident: false,
            state: null,
            smallBusiness: false,
            taxId: keep,
          }),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      }),
  )

  it('won’t make a person holding a sealed tax ID a company, through the API or the table', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.tax.update({
        vendorId: w.ade.id,
        version: 1,
        resident: true,
        state: 'Lagos',
        smallBusiness: false,
        taxId: { action: 'set', form: 'nin', number: '12345678901' },
      })
      const vendors = clientAs(tx, w.org.owner).client.projects.vendors
      await expect(
        vendors.update({ id: w.ade.id, expectedVersion: 2, kind: 'company' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'tax_id_held' },
        message: "Remove Ade Okafor's NIN before making them a company.",
      })
      const raw = await tx
        .transaction((sp) =>
          sp.execute(sql`update contacts set kind = 'company'
            where organization_id = ${w.org.id} and id = ${w.ade.id}`),
        )
        .then(() => null)
        .catch((e: unknown) => e)
      expect(isGuardViolation(raw, 'vendor_profiles_tax_id')).toBe(true)
    }),
  )

  it('answers not found for another organization’s vendor', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await createOrganization(tx)
      const theirs = clientAs(tx, other.owner).client.finance.vendorTax
      await expect(theirs.get({ vendorId: w.ade.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        theirs.update({
          vendorId: w.ade.id,
          version: 1,
          resident: false,
          state: null,
          smallBusiness: false,
          taxId: { action: 'remove' },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await sealedRow(tx, w.org.id, w.ade.id))?.form).toBeNull()
    }),
  )

  it('re-seals vendor tax IDs when the data key rotates', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.tax.update({
        vendorId: w.ade.id,
        version: 1,
        resident: true,
        state: 'Lagos',
        smallBusiness: false,
        taxId: { action: 'set', form: 'tax_id', number: PLANTED },
      })
      const was = await sealedRow(tx, w.org.id, w.ade.id)
      expect(await rotateDataKey(tx, w.org.id, keyring())).toMatchObject({ vendorTaxIds: 1 })
      const now = await sealedRow(tx, w.org.id, w.ade.id)
      expect(now?.keyId).not.toBe(was?.keyId)
      expect(now?.hash?.equals(was?.hash ?? Buffer.alloc(0))).toBe(false)
      const sealed = { ciphertext: now?.ciphertext ?? Buffer.alloc(0), keyId: now?.keyId ?? '' }
      const ref = { organizationId: w.org.id, contactId: w.ade.id }
      expect(await openIdNumber(tx, ref, sealed, keyring(), 'tin')).toBe(PLANTED)
    }),
  )
})

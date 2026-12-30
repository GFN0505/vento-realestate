import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rpcHandler } from '@/app'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { openIdNumber } from '@/pii/id-numbers'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { appRouter } from '@/router'
import { withRollback } from '@/test/db'
import { createOrganization, createVendor } from '@/test/factories'
import { clientAs, testContext } from '@/test/router-client'

// The planted-number search (decision 0041, plan §9) over everything a vendor's sealed tax ID
// could leak into, and the cases vendor-tax.test.ts leaves out (decision 0081).

const T = { timeout: 120_000 }

afterEach(() => {
  vi.restoreAllMocks()
})
const NIN = '58203917465'
const TAX_ID = '7391002640417'

/** Yesterday to today: the audit page's and export's date filters. */
const range = () => {
  const day = (ms: number) => new Date(Date.now() + ms).toISOString().slice(0, 10)
  return { from: day(-86_400_000), to: day(86_400_000) }
}

const update = (vendorId: string, version: number, over: Record<string, unknown> = {}) => ({
  vendorId,
  version,
  resident: true,
  state: 'Lagos' as const,
  smallBusiness: false,
  taxId: { action: 'keep' as const },
  ...over,
})

const set = (form: 'nin' | 'tax_id', number: string) => ({
  taxId: { action: 'set' as const, form, number },
})

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const person = (name: string) =>
    createVendor(tx, org, { name, kind: 'individual', vatRegistered: false })
  const ade = await person('Ade Okafor')
  const bola = await person('Bola Adeyemi')
  const client = clientAs(tx, org.owner).client
  return { org, ade, bola, client, tax: client.finance.vendorTax }
}

async function row(tx: DbOrTx, org: string, vendor: string) {
  const r = await tx.execute<{
    ciphertext: Buffer
    keyId: string
    hash: Buffer
    version: number
    last4: string
  }>(sql`select tax_id_ciphertext as ciphertext, tax_id_key_id as "keyId", tax_id_hash as hash,
      tax_id_last4 as last4, version from vendor_profiles
    where organization_id = ${org} and contact_id = ${vendor}`)
  const found = r.rows[0]
  if (!found) throw new Error('no profile')
  return found
}

describe('a planted NIN and Tax ID', () => {
  it('appear in no response, audit page, audit export or vendor page', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const seen: unknown[] = []
      seen.push(await w.tax.update(update(w.ade.id, 1, set('nin', NIN))))
      seen.push(await w.tax.update(update(w.ade.id, 2, set('tax_id', TAX_ID))))
      seen.push(await w.tax.update(update(w.ade.id, 3, { taxId: { action: 'remove' } })))
      seen.push(await w.tax.update(update(w.ade.id, 4, set('nin', NIN))))
      seen.push(await w.tax.get({ vendorId: w.ade.id }))
      seen.push(await w.client.projects.vendors.get({ id: w.ade.id }))
      seen.push(await w.client.audit.list({ ...range(), pageSize: 100 }))
      seen.push(await (await w.client.audit.export(range())).text())
      const stored = await tx.execute(sql`select to_jsonb(a) as row from audit_events a
        where organization_id = ${w.org.id}`)
      seen.push(stored.rows)
      const text = JSON.stringify(seen)
      expect(text).not.toContain(NIN)
      expect(text).not.toContain(TAX_ID)
      const audit = await tx.execute<{ metadata: { taxIdChange: string; form: string } }>(sql`
        select metadata from audit_events
        where organization_id = ${w.org.id} and action = 'finance.vendor_tax.updated'
        order by created_at, id`)
      expect(audit.rows.map((r) => r.metadata)).toEqual([
        { taxIdChange: 'Added', form: 'NIN' },
        { taxIdChange: 'Changed', form: 'Tax ID' },
        { taxIdChange: 'Removed', form: 'Tax ID' },
        { taxIdChange: 'Added', form: 'NIN' },
      ])
      expect(JSON.stringify(stored.rows)).not.toContain(NIN.slice(-4))
    }),
  )

  // Through the real RPC handler, whose interceptors log what fails: every logger call and every
  // line written to stdout or stderr while a succeeding and two failing updates run.
  it('reaches no log line, whether the update succeeds or fails', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const logged: unknown[] = []
      for (const level of ['debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
          logged.push(args)
        })
      }
      for (const stream of [process.stdout, process.stderr]) {
        vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
          logged.push(String(chunk))
          return true
        })
      }
      const handler = rpcHandler(appRouter)
      const call = async (input: unknown) => {
        const { response } = await handler.handle(
          new Request('http://localhost/rpc/finance/vendorTax/update', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ json: input }),
          }),
          { prefix: '/rpc', context: testContext(tx, w.org.owner) },
        )
        return { status: response?.status, body: await response?.text() }
      }
      const ok = await call(update(w.ade.id, 1, set('tax_id', TAX_ID)))
      // Refused after the number is sealed (a resident person needs a state) and before it is.
      const sealedThenRefused = await call(update(w.ade.id, 2, { ...set('nin', NIN), state: null }))
      const malformed = await call(update(w.ade.id, 2, set('nin', `${NIN}9`)))
      vi.restoreAllMocks()
      expect([ok.status, sealedThenRefused.status, malformed.status]).toEqual([200, 400, 400])
      const text = JSON.stringify([logged, ok, sealedThenRefused, malformed])
      for (const planted of [NIN, TAX_ID, `${NIN}9`]) expect(text).not.toContain(planted)
    }),
  )

  it('is not repeated by any refusal', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const company = await createVendor(tx, w.org, { name: 'BUA Distributors Ltd' })
      const refusals = [
        update(w.ade.id, 9, set('nin', NIN)),
        update(w.ade.id, 1, set('tax_id', NIN)),
        update(w.ade.id, 1, set('nin', `${NIN}x`)),
        update(w.ade.id, 1, set('nin', NIN.repeat(5))),
        update(w.ade.id, 1, { ...set('nin', NIN), state: null }),
        update(w.ade.id, 1, { ...set('nin', NIN), state: 'Atlantis' }),
        update(company.id, 1, set('nin', NIN)),
      ]
      for (const input of refusals) {
        const error = await w.tax
          .update(input as Parameters<typeof w.tax.update>[0])
          .then(() => null)
          .catch((e: Error & { data?: unknown }) => e)
        expect(error).not.toBeNull()
        const said = `${error?.message} ${JSON.stringify(error?.data)}`
        expect(said).not.toContain(NIN)
      }
    }),
  )

  it('shows only the last 4 of a company’s TIN', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const company = await createVendor(tx, w.org, {
        name: 'BUA Distributors Ltd',
        tin: '20417765-0001',
      })
      const got = await w.tax.get({ vendorId: company.id })
      expect(got.taxId).toEqual({ form: 'company_tin', last4: '0001' })
      expect(JSON.stringify(got)).not.toContain('20417765')
      // A company's other details save with its TIN untouched.
      const saved = await w.tax.update(
        update(company.id, 1, {
          state: null,
          smallBusiness: true,
          smallCompanyDeclaredOn: '2026-12-01',
          resident: false,
        }),
      )
      expect(saved).toMatchObject({
        smallBusiness: true,
        smallCompanyDeclaredOn: '2026-12-01',
        resident: false,
        version: 2,
      })
      const bare = await createVendor(tx, w.org, { name: 'No TIN Ltd' })
      expect((await w.tax.get({ vendorId: bare.id })).taxId).toBeNull()
    }),
  )
})

describe('the sealed value', () => {
  it('is bound to its person and organization, and hashed by form', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.tax.update(update(w.ade.id, 1, set('nin', NIN)))
      await w.tax.update(update(w.bola.id, 1, set('nin', NIN)))
      const ade = await row(tx, w.org.id, w.ade.id)
      const bola = await row(tx, w.org.id, w.bola.id)
      // Same number: one keyed hash to match on, two different ciphertexts.
      expect(ade.hash.equals(bola.hash)).toBe(true)
      expect(ade.ciphertext.equals(bola.ciphertext)).toBe(false)
      await expect(
        openIdNumber(tx, { organizationId: w.org.id, contactId: w.bola.id }, ade, keyring(), 'tin'),
      ).rejects.toThrow()
      const other = await world(tx)
      await other.tax.update(update(other.ade.id, 1, set('nin', NIN)))
      expect((await row(tx, other.org.id, other.ade.id)).hash.equals(ade.hash)).toBe(false)
    }),
  )

  it('rotates every holder twice, leaving versions and other organizations alone', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      await w.tax.update(update(w.ade.id, 1, set('nin', NIN)))
      await w.tax.update(update(w.bola.id, 1, set('tax_id', TAX_ID)))
      await other.tax.update(update(other.ade.id, 1, set('nin', NIN)))
      const untouched = await row(tx, other.org.id, other.ade.id)
      for (let i = 0; i < 2; i++) {
        expect(await rotateDataKey(tx, w.org.id, keyring())).toMatchObject({ vendorTaxIds: 2 })
      }
      for (const [vendor, number] of [
        [w.ade, NIN],
        [w.bola, TAX_ID],
      ] as const) {
        const now = await row(tx, w.org.id, vendor.id)
        expect(now.version).toBe(2)
        expect(now.last4).toBe(number.slice(-4))
        const ref = { organizationId: w.org.id, contactId: vendor.id }
        expect(await openIdNumber(tx, ref, now, keyring(), 'tin')).toBe(number)
      }
      expect((await row(tx, other.org.id, other.ade.id)).keyId).toBe(untouched.keyId)
    }),
  )

  it('lets a person become a company once it is removed', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.tax.update(update(w.ade.id, 1, set('nin', NIN)))
      await w.tax.update(update(w.ade.id, 2, { taxId: { action: 'remove' } }))
      await expect(
        w.client.projects.vendors.update({ id: w.ade.id, expectedVersion: 3, kind: 'company' }),
      ).resolves.toMatchObject({ kind: 'company' })
    }),
  )

  it('changes nothing, and audits nothing, on a save that changes nothing', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const same = await w.tax.update(update(w.ade.id, 1, { state: null }))
      expect(same.version).toBe(1)
      const removed = await w.tax.update(
        update(w.ade.id, 1, { state: null, taxId: { action: 'remove' } }),
      )
      expect(removed.version).toBe(1)
      const audit = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from audit_events where organization_id = ${w.org.id}
          and action = 'finance.vendor_tax.updated'`)
      expect(audit.rows[0]?.n).toBe(0)
    }),
  )

  it('asks for the state when a resident keeps a tax ID and clears it', T, () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.tax.update(update(w.ade.id, 1, set('nin', NIN)))
      await expect(w.tax.update(update(w.ade.id, 2, { state: null }))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'state_required' },
      })
    }),
  )
})

// 0111's rows (the 2027 limit and the small-supplier rule) are in bills.pay-rules.test.ts.
describe('the WHT rules 0108 seeds', () => {
  it('each carry an effective date, a source and the right unit, and none is confirmed', T, () =>
    withRollback(async (tx) => {
      const rules = await tx.execute<{
        code: string
        unit: string
        value: string
        from: string | null
        source: string
        verified: boolean
      }>(sql`select code, unit::text as unit, value::text, effective_from::text as "from",
          source, verified_at is not null as verified
        from statutory_rules where code like 'wht.%' and effective_from = '2025-01-01'
          and code <> 'wht.small_supplier_multiplier'
          -- 0115's due days (slice 10) are days of the month, tested in taxes.guards.
          and code not like 'wht.remittance_day_%'
        order by code`)
      expect(rules.rows).toHaveLength(20)
      for (const r of rules.rows) {
        expect(r.from, r.code).toBe('2025-01-01')
        expect(r.source.length, r.code).toBeGreaterThan(20)
        expect(r.verified, r.code).toBe(false)
        const unit =
          r.code === 'wht.no_tin_multiplier'
            ? 'multiplier'
            : r.code === 'wht.small_business_monthly_limit'
              ? 'naira'
              : 'percent'
        expect(r.unit, r.code).toBe(unit)
      }
    }),
  )
})

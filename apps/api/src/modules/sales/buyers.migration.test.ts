import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { phoneKey } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { contacts, statutoryRules } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { findRuleOn } from '@/platform/statutory'
import { withRollback } from '@/test/db'
import { createOrganization, createVendor } from '@/test/factories'

// Migrations 0049 and 0050 (plan §3, §11). Every test database runs 0000–0050 in one transaction
// (global-setup), so 0050's enum use as text is checked on every run. Vendors added the way 0048's
// app wrote them (phones as typed) get the same phone key the shared function gives; the widen
// keeps VAT's value; the data statement is idempotent.

const drizzle = resolve(import.meta.dirname, '../../../drizzle')
const read = (name: string) => readFileSync(resolve(drizzle, name), 'utf8')

const idempotent = read('0050_buyers_guards.sql')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.includes('Idempotent'))

async function run(tx: DbOrTx) {
  for (const statement of idempotent) await tx.execute(sql.raw(statement))
}

const VENDOR_PHONES = ['0803 000 4101', '0805 000 2290', '0809 000 3318', '+234 1 270 4455', null]

describe('migrations 0049 and 0050', () => {
  it('only add: no drop, and the generated columns are added, never dropped and re-added', () => {
    const buyers = read('0049_buyers.sql')
    expect(buyers).not.toMatch(/\bDROP\b/i)
    expect(buyers.indexOf('CREATE FUNCTION contact_phone_key')).toBeLessThan(
      buyers.indexOf('"phone_key" text GENERATED ALWAYS AS (contact_phone_key(phone)) STORED'),
    )
    expect(read('0050_buyers_guards.sql')).not.toMatch(/\bDROP\b/i)
  })

  it("gives vendors' phones as typed the shared phone key, and a null segment", () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      for (const [i, phone] of VENDOR_PHONES.entries()) {
        await createVendor(tx, org, { name: `Vendor ${i}`, phone })
      }
      const rows = await tx
        .select({ phone: contacts.phone, key: contacts.phoneKey, segment: contacts.segment })
        .from(contacts)
        .where(eq(contacts.organizationId, org.id))
      expect(rows).toHaveLength(VENDOR_PHONES.length)
      for (const r of rows) {
        expect(r.key, r.phone ?? 'null').toBe(phoneKey(r.phone))
        expect(r.segment).toBeNull()
      }
    }))

  it('widens statutory values to numeric(18,4), keeping VAT at 7.5', () =>
    withRollback(async (tx) => {
      const { rows } = await tx.execute<{ type: string }>(sql`
        select format_type(a.atttypid, a.atttypmod) as type from pg_attribute a
        where a.attrelid = 'statutory_rules'::regclass and a.attname = 'value'`)
      expect(rows[0]?.type).toBe('numeric(18,4)')
      const vat = await findRuleOn(tx, 'vat.standard_rate', '2026-12-01')
      expect(vat?.value).toBe('7.5000')
    }))

  it('seeds the source-of-funds threshold once, unverified, and keeps its value fixed', () =>
    withRollback(async (tx) => {
      await run(tx)
      await run(tx)
      const rules = await tx
        .select()
        .from(statutoryRules)
        .where(
          and(
            eq(statutoryRules.code, 'aml.source_of_funds_threshold'),
            eq(statutoryRules.jurisdiction, 'NG'),
          ),
        )
      expect(rules).toHaveLength(1)
      expect(rules[0]).toMatchObject({
        value: '5000000.0000',
        unit: 'naira',
        effectiveFrom: '2026-01-01',
        verifiedAt: null,
      })
      expect(await findRuleOn(tx, 'aml.source_of_funds_threshold', '2026-12-01')).toMatchObject({
        value: '5000000.0000',
      })
      const error = await tx
        .transaction((inner) =>
          inner
            .update(statutoryRules)
            .set({ value: '1000000.0000' })
            .where(eq(statutoryRules.code, 'aml.source_of_funds_threshold')),
        )
        .catch((e: unknown) => e)
      expect(isGuardViolation(error, 'statutory_rules_fixed')).toBe(true)
    }))
})

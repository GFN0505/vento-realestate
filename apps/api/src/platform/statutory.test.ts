import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { statutoryRules } from '@/db/schema'
import { type GuardName, isCheckViolation, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { ruleOn } from './statutory'

// The VAT rule from 0041 (7.5% from 1 Jan 2026, unverified) and the guards that keep rules
// dated and fixed. Tests that change it take the code's advisory lock first (the overlap guard
// does too), so parallel files never see each other's rules.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

async function seeded(tx: DbOrTx) {
  const [row] = await tx
    .select()
    .from(statutoryRules)
    .where(eq(statutoryRules.effectiveFrom, '2026-01-01'))
  if (!row) throw new Error('0041 did not seed the VAT rule')
  return row
}

const newRule = (from: string, value = '10.0000') => ({
  code: 'vat.standard_rate',
  value,
  unit: 'percent' as const,
  effectiveFrom: from,
  source: 'A later finance act (test)',
})

describe('statutory rules', () => {
  it('seeds 7.5% VAT from 1 Jan 2026, open-ended and not yet verified', () =>
    withRollback(async (tx) => {
      expect(await ruleOn(tx, 'vat.standard_rate', '2026-12-02')).toMatchObject({
        jurisdiction: 'NG',
        value: '7.5000',
        unit: 'percent',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        verifiedAt: null,
      })
    }))

  it('picks the rule in force on the date, the end date being exclusive', () =>
    withRollback(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('statutory_rules:vat.standard_rate:NG', 0))`,
      )
      const old = await seeded(tx)
      await tx
        .update(statutoryRules)
        .set({ effectiveTo: '2027-04-01' })
        .where(eq(statutoryRules.id, old.id))
      await tx.insert(statutoryRules).values(newRule('2027-04-01'))
      expect((await ruleOn(tx, 'vat.standard_rate', '2027-03-31')).value).toBe('7.5000')
      expect((await ruleOn(tx, 'vat.standard_rate', '2027-04-01')).value).toBe('10.0000')
    }))

  it('answers vat_rule_missing for a day no rule covers', () =>
    withRollback(async (tx) => {
      await expect(ruleOn(tx, 'vat.standard_rate', '2025-12-31')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'vat_rule_missing' },
        message:
          "Vento Real Estate has no VAT rate for 31 Dec 2025 yet, so this can't be worked out. Contact Vento Real Estate support.",
      })
      await expect(ruleOn(tx, 'vat.standard_rate', '2026-01-01', 'GH')).rejects.toMatchObject({
        data: { reason: 'vat_rule_missing' },
      })
    }))

  it('refuses a rule overlapping another for the same code and country', () =>
    withRollback(async (tx) => {
      await refused(tx, 'statutory_rules_no_overlap', (i) =>
        i.insert(statutoryRules).values(newRule('2026-06-01')),
      )
      await refused(tx, 'statutory_rules_no_overlap', (i) =>
        i.insert(statutoryRules).values({ ...newRule('2025-01-01'), effectiveTo: '2026-01-02' }),
      )
      // Ending the day the other starts doesn't overlap; another country doesn't either.
      await tx
        .insert(statutoryRules)
        .values({ ...newRule('2025-01-01', '5.0000'), effectiveTo: '2026-01-01' })
      await tx.insert(statutoryRules).values({ ...newRule('2026-06-01'), jurisdiction: 'GH' })
      expect((await ruleOn(tx, 'vat.standard_rate', '2025-06-01')).value).toBe('5.0000')
    }))

  it('keeps a rule’s value and source; only its end and verification change', () =>
    withRollback(async (tx) => {
      const old = await seeded(tx)
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i.update(statutoryRules).set({ value: '8.0000' }).where(eq(statutoryRules.id, old.id)),
      )
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i.delete(statutoryRules).where(eq(statutoryRules.id, old.id)),
      )
      await tx
        .update(statutoryRules)
        .set({ verifiedAt: new Date(), verifiedBy: 'Aisha Bello (Finance)' })
        .where(eq(statutoryRules.id, old.id))
      expect((await ruleOn(tx, 'vat.standard_rate', '2026-12-02')).verifiedAt).not.toBeNull()
    }))

  it('takes the rule from its first day, and ends it the day before the next begins', () =>
    withRollback(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('statutory_rules:vat.standard_rate:NG', 0))`,
      )
      expect((await ruleOn(tx, 'vat.standard_rate', '2026-01-01')).value).toBe('7.5000')
      // A one-day rule: in force on its day, gone the day after.
      const old = await seeded(tx)
      await tx
        .update(statutoryRules)
        .set({ effectiveTo: '2026-03-01' })
        .where(eq(statutoryRules.id, old.id))
      await tx
        .insert(statutoryRules)
        .values({ ...newRule('2026-03-01'), effectiveTo: '2026-03-02' })
      expect((await ruleOn(tx, 'vat.standard_rate', '2026-03-01')).value).toBe('10.0000')
      await expect(ruleOn(tx, 'vat.standard_rate', '2026-03-02')).rejects.toMatchObject({
        data: { reason: 'vat_rule_missing' },
      })
      // The day before the one-day rule is still the old rule.
      expect((await ruleOn(tx, 'vat.standard_rate', '2026-02-28')).value).toBe('7.5000')
    }))

  it('refuses a rule that ends on or before the day it starts', () =>
    withRollback(async (tx) => {
      for (const to of ['2027-01-01', '2026-12-31']) {
        const failed = await attempt(tx, (i) =>
          i.insert(statutoryRules).values({
            ...newRule('2027-01-01'),
            jurisdiction: 'GH',
            effectiveTo: to,
          }),
        )
        expect(isCheckViolation(failed, 'statutory_rules_effective_order'), to).toBe(true)
      }
    }))

  it('refuses stretching a rule’s end over the next one, and changing its unit or source', () =>
    withRollback(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('statutory_rules:vat.standard_rate:NG', 0))`,
      )
      const old = await seeded(tx)
      await tx
        .update(statutoryRules)
        .set({ effectiveTo: '2027-04-01' })
        .where(eq(statutoryRules.id, old.id))
      await tx.insert(statutoryRules).values(newRule('2027-04-01'))
      // An end once set never moves (so a day's rule never changes after the fact): the fixed
      // guard answers before the overlap one would.
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i
          .update(statutoryRules)
          .set({ effectiveTo: '2027-04-02' })
          .where(eq(statutoryRules.id, old.id)),
      )
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i
          .update(statutoryRules)
          .set({ effectiveTo: '2027-03-01' })
          .where(eq(statutoryRules.id, old.id)),
      )
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i.update(statutoryRules).set({ effectiveTo: null }).where(eq(statutoryRules.id, old.id)),
      )
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i
          .update(statutoryRules)
          .set({ source: 'Something else entirely' })
          .where(eq(statutoryRules.id, old.id)),
      )
      await refused(tx, 'statutory_rules_fixed', (i) =>
        i
          .update(statutoryRules)
          .set({ effectiveFrom: '2025-06-01' })
          .where(eq(statutoryRules.id, old.id)),
      )
    }))

  it('refuses TRUNCATE on the rules', () =>
    withRollback(async (tx) => {
      // Asserted from the catalog, as the other guard tests do: running TRUNCATE ... CASCADE takes
      // ACCESS EXCLUSIVE locks on the rules and on purchase orders and everything under them, which
      // deadlocks with procurement test files running in parallel (a flaky CI failure).
      expect(await truncateGuardedTables(tx)).toContain('statutory_rules')
      const guard = await tx.execute<{ fn: string }>(sql`
        select p.proname as fn
        from pg_trigger t
        join pg_proc p on p.oid = t.tgfoid
        where t.tgrelid = 'statutory_rules'::regclass and not t.tgisinternal
          and t.tgenabled <> 'D' and (t.tgtype & 2) <> 0 and (t.tgtype & 32) <> 0
      `)
      expect(guard.rows.map((r) => r.fn)).toContain('statutory_rules_no_truncate')
    }))
})

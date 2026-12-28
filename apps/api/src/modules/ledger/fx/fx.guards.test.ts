import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { journalEntries, journalLines } from '@/db/schema'
import { nextEntityNumber } from '@/lib/counters'
import { guardDetail, isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { addBankChildren } from '../bank-children'
import { why } from '../ledger.raw.test-world'
import {
  bankAccount,
  cr,
  dr,
  ledgerWorld,
  refused,
  START,
  settle,
  type TestLine,
} from '../ledger.test-world'
import { addRateRow } from './fx.test-world'

// Slice 7's guards hit with plain SQL, the way a forgotten path would (Finance slice 7 plan §3
// `0105`, §9 "Guards"; decisions 0077, 0078): a rate's identity never changes, a used or
// withdrawn rate is kept; revaluation runs and inputs are append-only; a run is dated where a
// record may be (a start run only at the start, nothing locked); each input is checked against
// its account and rate; and at commit a run and its entry say exactly the same thing.

const T = { timeout: 60_000 }
const DEC = '2026-12-31'
const RATE = '1500.000000'

type W = Awaited<ReturnType<typeof fxWorld>>

/** The ledger world with a USD account in Victoria Gardens (1150-01) and a CBN USD rate. */
async function fxWorld(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  const usdBank = await bankAccount(tx, w.org, w.victoria.id, {
    bankName: 'Wema Bank USD',
    number: 'US64SVBKUS6S3300958879',
    currency: 'USD',
  })
  await addBankChildren(tx, { organizationId: w.org.id, userId: w.org.owner.id, name: 'Owner' })
  const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${w.org.id} and collection_account_id = ${usdBank}`)
  const usdAccount = rows[0]?.id
  if (!usdAccount) throw new Error('no USD account')
  const rateId = await addRateRow(tx, w.org, { currency: 'USD', date: DEC, rate: RATE })
  return { ...w, usdBank, usdAccount, rateId, fxAccount: await w.accountId('7110') }
}

const run = (tx: DbOrTx, w: W, o: { kind?: 'month_end' | 'start'; on?: string } = {}) =>
  tx
    .execute<{ id: string }>(sql`
      insert into fx_revaluations (organization_id, entity_id, kind, revalued_on, posted_by_user_id)
      values (${w.org.id}, ${w.victoria.id}, ${o.kind ?? 'month_end'}, ${o.on ?? DEC},
        ${w.org.owner.id})
      returning id`)
    .then((r) => {
      const id = r.rows[0]?.id
      if (!id) throw new Error('no run')
      return id
    })

type Input = {
  balance?: string
  carrying?: string
  rate?: string
  rateId?: string
  rateDate?: string
  accountId?: string
  bank?: string | null
  position?: number
}

/** A bank input: $1,000 carried at ₦1,499,000 revalued at ₦1,500 (₦1,000 up) unless told. */
const input = (tx: DbOrTx, w: W, runId: string, o: Input = {}) => {
  const balance = o.balance ?? '1000.00'
  const rate = o.rate ?? RATE
  return tx.execute(sql`
    insert into fx_revaluation_lines (organization_id, entity_id, revaluation_id, position,
      account_id, currency, collection_account_id, currency_balance, carrying_ngn, fx_rate_id,
      fx_rate, fx_rate_source, fx_rate_date, new_ngn, difference_ngn)
    values (${w.org.id}, ${w.victoria.id}, ${runId}, ${o.position ?? 1},
      ${o.accountId ?? w.usdAccount}, 'USD', ${o.bank === undefined ? w.usdBank : o.bank},
      ${balance}, ${o.carrying ?? '1499000.00'}, ${o.rateId ?? w.rateId}, ${rate}, 'cbn_official',
      ${o.rateDate ?? DEC}, round(${balance}::numeric * ${rate}::numeric, 2),
      round(${balance}::numeric * ${rate}::numeric, 2) - ${o.carrying ?? '1499000.00'}::numeric)`)
}

/** The run's entry and posting link, without running the commit checks. */
async function entry(tx: DbOrTx, w: W, runId: string, lines: TestLine[], o: { on?: string } = {}) {
  const on = o.on ?? DEC
  const [e] = await tx
    .insert(journalEntries)
    .values({
      organizationId: w.org.id,
      entityId: w.victoria.id,
      number: await nextEntityNumber(tx, w.org.id, w.victoria.id, 'journal_entry'),
      entryDate: on,
      sourceType: 'fx_revaluation',
      sourceId: runId,
      event: 'posted',
      description: 'Revaluation',
      postedByUserId: w.org.owner.id,
      lineCount: lines.length,
    })
    .returning()
  if (!e) throw new Error('no entry')
  await tx.insert(journalLines).values(
    lines.map((l, i) => ({
      organizationId: w.org.id,
      entityId: w.victoria.id,
      entryId: e.id,
      entryDate: on,
      position: i + 1,
      currency: 'NGN',
      currencyAmount: '0',
      ...l,
    })),
  )
  await tx.execute(sql`
    insert into posting_links (organization_id, entity_id, source_type, source_id, event, outcome,
      entry_id)
    values (${w.org.id}, ${w.victoria.id}, 'fx_revaluation', ${runId}, 'posted', 'posted', ${e.id})`)
  return e
}

const usdUp = (w: W, amount = '1000.00') =>
  dr(w.usdAccount, amount, {
    currency: 'USD',
    currencyAmount: '0',
    fxRate: RATE,
    fxRateSource: 'cbn_official',
    fxRateDate: DEC,
    collectionAccountId: w.usdBank,
  })

/** A whole, correct run: one input up ₦1,000 and its entry. */
async function postedRun(tx: DbOrTx, w: W) {
  const runId = await run(tx, w)
  await input(tx, w, runId)
  await entry(tx, w, runId, [usdUp(w), cr(w.fxAccount, '1000.00')])
  await settle(tx)
  return runId
}

const guard = (e: unknown, name: Parameters<typeof isGuardViolation>[1], detail: string) => {
  expect(isGuardViolation(e, name), why(e)).toBe(true)
  expect(guardDetail(e).detail).toBe(detail)
}

describe('raw SQL: a rate', T, () => {
  it('never changes its currency, date, source or who entered it', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      for (const set of [
        sql`currency = 'GBP'`,
        sql`rate_date = rate_date - 1`,
        sql`source = 'bank'`,
        sql`entered_by_user_id = ${w.org.owner.id}::uuid, created_at = created_at - interval '1 day'`,
      ]) {
        const e = await refused(tx, (t) =>
          t.execute(sql`update fx_rates set ${set} where id = ${w.rateId}`),
        )
        guard(e, 'fx_rates_guard', 'fixed')
      }
    }))

  it('moves its version by exactly one with each change', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const same = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set rate = 1501 where id = ${w.rateId}`),
      )
      guard(same, 'fx_rates_guard', 'version')
      const jump = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set version = 3 where id = ${w.rateId}`),
      )
      guard(jump, 'fx_rates_guard', 'version')
      await tx.execute(sql`update fx_rates set rate = 1501, version = 2 where id = ${w.rateId}`)
    }))

  it('withdraws once, changing nothing else, and then never changes or goes', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const withdraw = (extra = sql``) =>
        sql`update fx_rates set withdrawn_at = now(), withdrawn_by_user_id = ${w.org.owner.id},
          withdraw_reason = 'Wrong day' ${extra} where id = ${w.rateId}`
      const changing = await refused(tx, (t) => t.execute(withdraw(sql`, rate = 1501`)))
      guard(changing, 'fx_rates_guard', 'withdraw_changes')
      await tx.execute(withdraw())
      const again = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set note = 'x' where id = ${w.rateId}`),
      )
      guard(again, 'fx_rates_guard', 'withdrawn')
      const gone = await refused(tx, (t) =>
        t.execute(sql`delete from fx_rates where id = ${w.rateId}`),
      )
      guard(gone, 'fx_rates_guard', 'delete_withdrawn')
    }))

  it('is never truncated, and a rate a revaluation used is kept as it is', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const t1 = await refused(tx, (t) => t.execute(sql`truncate fx_rates cascade`))
      expect(
        isGuardViolation(t1, 'fx_rates_guard') ||
          isGuardViolation(t1, 'fx_revaluations_append_only'),
        why(t1),
      ).toBe(true)
      await postedRun(tx, w)
      const change = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set rate = 1501, version = 2 where id = ${w.rateId}`),
      )
      guard(change, 'fx_rates_guard', 'used')
      const remove = await refused(tx, (t) =>
        t.execute(sql`delete from fx_rates where id = ${w.rateId}`),
      )
      guard(remove, 'fx_rates_guard', 'delete_used')
      // Withdrawing a used rate is the way out.
      await tx.execute(sql`update fx_rates set withdrawn_at = now(),
        withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Republished'
        where id = ${w.rateId}`)
    }))

  it('allows one live rate per currency, day and source', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const e = await refused(tx, (t) =>
        addRateRow(t, w.org, { currency: 'USD', date: DEC, rate: '1490' }),
      )
      expect((e as { cause?: { constraint?: string } }).cause?.constraint).toBe(
        'fx_rates_live_unique',
      )
    }))
})

describe('raw SQL: a revaluation run', T, () => {
  it('posts when its entry says exactly what its inputs do, and is then append-only', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const runId = await postedRun(tx, w)
      for (const write of [
        sql`update fx_revaluations set revalued_on = revalued_on where id = ${runId}`,
        sql`delete from fx_revaluations where id = ${runId}`,
        sql`update fx_revaluation_lines set position = 2 where revaluation_id = ${runId}`,
        sql`delete from fx_revaluation_lines where revaluation_id = ${runId}`,
      ]) {
        const e = await refused(tx, (t) => t.execute(write))
        expect(isGuardViolation(e, 'fx_revaluations_append_only'), why(e)).toBe(true)
      }
    }))

  it('refuses a run without its entry, and an entry without its run', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const alone = await refused(tx, async (t) => {
        const runId = await run(t, w)
        await input(t, w, runId)
      })
      guard(alone, 'fx_revaluations_posted', 'no_entry')
      const orphan = await refused(tx, async (t) => {
        await entry(t, w, '01900000-0000-7000-8000-000000000000', [
          usdUp(w),
          cr(w.fxAccount, '1000.00'),
        ])
      })
      expect(
        isGuardViolation(orphan, 'fx_revaluations_posted') ||
          (orphan as { cause?: { code?: string } }).cause?.code === '23503',
        why(orphan),
      ).toBe(true)
    }))

  it('refuses an entry whose lines differ from the inputs', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const cases: [string, TestLine[]][] = [
        ['wrong amount', [usdUp(w, '999.00'), cr(w.fxAccount, '999.00')]],
        ['wrong offset account', [usdUp(w), cr(await w.accountId('3200'), '1000.00')]],
        [
          'an extra pair',
          [usdUp(w), cr(w.fxAccount, '1000.00'), dr(w.fxAccount, '5.00'), cr(w.fxAccount, '5.00')],
        ],
      ]
      for (const [name, lines] of cases) {
        const e = await refused(tx, async (t) => {
          const runId = await run(t, w)
          await input(t, w, runId)
          await entry(t, w, runId, lines)
        })
        expect(isGuardViolation(e, 'fx_revaluations_posted'), `${name}: ${why(e)}`).toBe(true)
        expect(guardDetail(e).detail, name).toBe('entry_lines')
      }
    }))

  it('is dated where a record may be: not in a locked month or on the start', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const onStart = await refused(tx, (t) => run(t, w, { on: START }))
      expect(isGuardViolation(onStart, 'ledger_source_open'), why(onStart)).toBe(true)
      await setLockForTest(tx, w.org, w.victoria.id, DEC)
      const locked = await refused(tx, (t) => run(t, w))
      expect(isGuardViolation(locked, 'ledger_source_open'), why(locked)).toBe(true)
      expect(guardDetail(locked).detail).toBe('books_locked')
    }))

  it('revalues the start only at the start, once started, with nothing locked', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const notStarted = await refused(tx, (t) =>
        t.execute(sql`insert into fx_revaluations (organization_id, entity_id, kind, revalued_on,
          posted_by_user_id) values (${w.org.id}, ${w.parkview.id}, 'start', ${START},
          ${w.org.owner.id})`),
      )
      expect(
        isGuardViolation(notStarted, 'fx_revaluation_start') ||
          (notStarted as { cause?: { code?: string } }).cause?.code === '23503',
        why(notStarted),
      ).toBe(true)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const parkStart = await refused(tx, (t) =>
        t.execute(sql`insert into fx_revaluations (organization_id, entity_id, kind, revalued_on,
          posted_by_user_id) values (${w.org.id}, ${w.parkview.id}, 'start', '2026-11-29',
          ${w.org.owner.id})`),
      )
      guard(parkStart, 'fx_revaluation_start', 'date')
      await setLockForTest(tx, w.org, w.victoria.id, DEC)
      const locked = await refused(tx, (t) => run(t, w, { kind: 'start', on: START }))
      guard(locked, 'fx_revaluation_start', 'locked')
    }))
})

describe('raw SQL: a revaluation input', T, () => {
  it('copies a live rate exactly, dated on or before the run', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const early = await addRateRow(tx, w.org, {
        currency: 'USD',
        date: '2026-12-20',
        rate: '1480',
      })
      const cases: [string, Input, string][] = [
        ['another value', { rate: '1499.000000' }, 'rate_copy'],
        ['another date', { rateDate: '2026-12-30' }, 'rate_copy'],
        ['another rate row', { rateId: early }, 'rate_copy'],
      ]
      for (const [name, o, detail] of cases) {
        const e = await refused(tx, async (t) => input(t, w, await run(t, w), o))
        expect(isGuardViolation(e, 'fx_revaluation_lines_check'), `${name}: ${why(e)}`).toBe(true)
        expect(guardDetail(e).detail, name).toBe(detail)
      }
      await tx.execute(sql`update fx_rates set withdrawn_at = now(),
        withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Wrong' where id = ${early}`)
      const withdrawn = await refused(tx, async (t) =>
        input(t, w, await run(t, w), {
          rateId: early,
          rate: '1480.000000',
          rateDate: '2026-12-20',
        }),
      )
      guard(withdrawn, 'fx_revaluation_lines_check', 'rate_withdrawn')
    }))

  it('refuses an account that does not revalue, or a bank input naming another account', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const notRevalued = await refused(tx, async (t) =>
        input(t, w, await run(t, w), { accountId: await w.accountId('1240'), bank: w.wema }),
      )
      guard(notRevalued, 'fx_revaluation_lines_check', 'not_revalued')
      const otherBank = await refused(tx, async (t) =>
        input(t, w, await run(t, w), { bank: w.wema }),
      )
      guard(otherBank, 'fx_revaluation_lines_check', 'bank_account')
    }))

  it('refuses an input whose naira is not balance × rate, or whose difference is off', () =>
    withRollback(async (tx) => {
      const w = await fxWorld(tx)
      const e = await refused(tx, async (t) => {
        const runId = await run(t, w)
        await t.execute(sql`
          insert into fx_revaluation_lines (organization_id, entity_id, revaluation_id, position,
            account_id, currency, collection_account_id, currency_balance, carrying_ngn,
            fx_rate_id, fx_rate, fx_rate_source, fx_rate_date, new_ngn, difference_ngn)
          values (${w.org.id}, ${w.victoria.id}, ${runId}, 1, ${w.usdAccount}, 'USD', ${w.usdBank},
            1000, 1499000, ${w.rateId}, ${RATE}, 'cbn_official', ${DEC}, 1500000.01, 1000.01)`)
      })
      expect((e as { cause?: { constraint?: string } }).cause?.constraint, why(e)).toBe(
        'fx_revaluation_lines_new_ngn',
      )
    }))
})

import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { journalEntries, journalLines } from '@/db/schema'
import { nextEntityNumber } from '@/lib/counters'
import { guardDetail, isGuardViolation } from '@/lib/errors'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createUser, startBooks } from '@/test/factories'
import { addBankChildren } from '../bank-children'
import { why } from '../ledger.raw.test-world'
import { bankAccount, cr, dr, refused, START, settle, type TestLine } from '../ledger.test-world'
import { addRateRow, rateRow } from './fx.test-world'

// 0105 hunted past the builder's cases: every frozen column of a rate, and the deferred
// entry-equals-inputs check on refunds-payable (per sale) units, two currencies, the start run
// and late writes. Raw SQL, as a forgotten path would.

const T = { timeout: 120_000 }
const DEC = '2026-12-31'

async function world(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  // Real foreign sales (0106 ties a sale's input to its currency, buyer and project): Adaeze's in
  // GBP, Chidi's in USD, and a second GBP one of Adaeze's.
  const sale = await w.offer('A-02', w.adaeze.id, { fx: { rate: '1960', currency: 'GBP' } })
  const second = await w.offer('A-03', w.chidi.id, { fx: { rate: '1450', currency: 'USD' } })
  const third = await w.offer('A-01', w.adaeze.id, {
    listPrice: '90000000.00',
    fx: { rate: '1990', currency: 'GBP' },
  })
  await startBooks(tx, w.org, w.victoria.id, { startOn: START })
  const usdBank = await bankAccount(tx, w.org, w.victoria.id, {
    bankName: 'Zenith USD',
    number: 'US00ZEIB000000000001',
    currency: 'USD',
  })
  await addBankChildren(tx, { organizationId: w.org.id, userId: w.org.owner.id, name: 'Owner' })
  const one = async (q: ReturnType<typeof sql>) => {
    const { rows } = await tx.execute<{ id: string }>(q)
    if (!rows[0]) throw new Error('nothing found')
    return rows[0].id
  }
  const account = (code: string) =>
    one(sql`select id from ledger_accounts where organization_id = ${w.org.id} and code = ${code}`)
  const gbp = await addRateRow(tx, w.org, { currency: 'GBP', date: DEC, rate: '1975' })
  const usd = await addRateRow(tx, w.org, { currency: 'USD', date: DEC, rate: '1400' })
  return {
    ...w,
    sale,
    second,
    third,
    usdBank,
    usdAccount: await one(sql`select id from ledger_accounts
      where organization_id = ${w.org.id} and collection_account_id = ${usdBank}`),
    payable: await account('2220'),
    unrealised: await account('7110'),
    realised: await account('7100'),
    equity: await account('3200'),
    rates: { GBP: gbp, USD: usd },
  }
}
type W = Awaited<ReturnType<typeof world>>

const RATES = { GBP: '1975.000000', USD: '1400.000000' } as const

type Kind = 'month_end' | 'start'
const sourceOf = (kind: Kind) => (kind === 'start' ? 'opening_revaluation' : 'fx_revaluation')

async function run(tx: DbOrTx, w: W, kind: Kind = 'month_end', on = DEC) {
  const { rows } = await tx.execute<{ id: string }>(sql`
    insert into fx_revaluations (organization_id, entity_id, kind, revalued_on, posted_by_user_id)
    values (${w.org.id}, ${w.victoria.id}, ${kind}, ${on}, ${w.org.owner.id}) returning id`)
  if (!rows[0]) throw new Error('no run')
  return rows[0].id
}

type Unit = {
  currency: 'GBP' | 'USD'
  /** Signed, debit positive. */
  balance: string
  carrying: string
  sale?: string
  contact?: string
  project?: string
  rateId?: string
  rateDate?: string
}

/** The sale's own buyer (Chidi's USD sale; Adaeze's otherwise). */
const buyerOf = (w: W, sale: string) => (sale === w.second ? w.chidi.id : w.adaeze.id)

/** One input; a sale unit on 2220, else the USD bank account. */
const input = (tx: DbOrTx, w: W, runId: string, position: number, u: Unit) => {
  const rate = RATES[u.currency]
  return tx.execute(sql`
    insert into fx_revaluation_lines (organization_id, entity_id, revaluation_id, position,
      account_id, currency, subscription_id, contact_id, project_id, collection_account_id,
      currency_balance, carrying_ngn, fx_rate_id, fx_rate, fx_rate_source, fx_rate_date,
      new_ngn, difference_ngn)
    values (${w.org.id}, ${w.victoria.id}, ${runId}, ${position},
      ${u.sale ? w.payable : w.usdAccount}, ${u.currency}, ${u.sale ?? null},
      ${u.sale ? (u.contact ?? buyerOf(w, u.sale)) : null}, ${u.sale ? (u.project ?? w.vg.id) : null},
      ${u.sale ? null : w.usdBank}, ${u.balance}, ${u.carrying},
      ${u.rateId ?? w.rates[u.currency]}, ${rate}, 'cbn_official', ${u.rateDate ?? DEC},
      round(${u.balance}::numeric * ${rate}::numeric, 2),
      round(${u.balance}::numeric * ${rate}::numeric, 2) - ${u.carrying}::numeric)`)
}

const fx = (currency: 'GBP' | 'USD', date = DEC) => ({
  currency,
  currencyAmount: '0',
  fxRate: RATES[currency],
  fxRateSource: 'cbn_official' as const,
  fxRateDate: date,
})

/** The 2220 line of a sale unit: `side` for amount, with the sale's dimensions. */
const saleLine = (
  w: W,
  side: typeof dr,
  amount: string,
  sale: string,
  o: { currency?: 'GBP' | 'USD'; date?: string; more?: Partial<TestLine> } = {},
) =>
  side(w.payable, amount, {
    ...fx(o.currency ?? 'GBP', o.date),
    subscriptionId: sale,
    contactId: buyerOf(w, sale),
    projectId: w.vg.id,
    ...o.more,
  })

async function entry(
  tx: DbOrTx,
  w: W,
  runId: string,
  lines: TestLine[],
  o: { kind?: Kind; on?: string; entityId?: string } = {},
) {
  const on = o.on ?? DEC
  const entityId = o.entityId ?? w.victoria.id
  const source = sourceOf(o.kind ?? 'month_end')
  const [e] = await tx
    .insert(journalEntries)
    .values({
      organizationId: w.org.id,
      entityId,
      number: await nextEntityNumber(tx, w.org.id, entityId, 'journal_entry'),
      entryDate: on,
      sourceType: source,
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
      entityId,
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
    values (${w.org.id}, ${entityId}, ${source}, ${runId}, 'posted', 'posted', ${e.id})`)
  return e
}

/** A run of `units` with `lines`, in a savepoint with the commit checks run. */
const attempt = (
  tx: DbOrTx,
  w: W,
  units: (w: W) => Unit[],
  lines: TestLine[],
  o: { kind?: Kind; on?: string } = {},
) =>
  refused(tx, async (t) => {
    const runId = await run(t, w, o.kind, o.on)
    for (const [i, u] of units(w).entries()) await input(t, w, runId, i + 1, u)
    await entry(t, w, runId, lines, o)
  })

const notExact = (e: unknown, name: string) => {
  expect(isGuardViolation(e, 'fx_revaluations_posted'), `${name}: ${why(e)}`).toBe(true)
  expect(guardDetail(e).detail, name).toBe('entry_lines')
}

/** £1,000 owed to Adaeze's sale, carried at ₦1,960: ₦15,000 more at ₦1,975. */
const gbpUnit = (w: W): Unit => ({
  currency: 'GBP',
  balance: '-1000.00',
  carrying: '-1960000.00',
  sale: w.sale,
})
/** $1,000 owed to the second sale, carried at ₦1,450: ₦50,000 less at ₦1,400. */
const usdUnit = (w: W): Unit => ({
  currency: 'USD',
  balance: '-1000.00',
  carrying: '-1450000.00',
  sale: w.second,
})

describe('0105 a rate: every frozen column', T, () => {
  it.each([
    ['organization_id', sql`organization_id = uuidv7()`],
    ['id', sql`id = uuidv7()`],
    ['currency', sql`currency = 'EUR'`],
    ['rate_date', sql`rate_date = rate_date + 1`],
    ['source', sql`source = 'manual'`],
    ['created_at', sql`created_at = created_at - interval '1 second'`],
  ])('never changes %s, even with the version moved', (_column, set) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set ${set}, version = version + 1 where id = ${w.rates.GBP}`),
      )
      expect(isGuardViolation(e, 'fx_rates_guard'), why(e)).toBe(true)
      expect(guardDetail(e).detail).toBe('fixed')
    }),
  )

  it('never changes who entered it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const someone = await createUser(tx)
      const e = await refused(tx, (t) =>
        t.execute(
          sql`update fx_rates set entered_by_user_id = ${someone.id} where id = ${w.rates.GBP}`,
        ),
      )
      expect(guardDetail(e).detail, why(e)).toBe('fixed')
    }))

  it('moves the version with a note change, never back, never on its own', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = w.rates.GBP
      const silent = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set note = 'quiet' where id = ${id}`),
      )
      expect(guardDetail(silent).detail, why(silent)).toBe('version')
      await tx.execute(sql`update fx_rates set note = 'typed', version = 2 where id = ${id}`)
      for (const version of [1, 4]) {
        const e = await refused(tx, (t) =>
          t.execute(sql`update fx_rates set note = 'x', version = ${version} where id = ${id}`),
        )
        expect(guardDetail(e).detail, why(e)).toBe('version')
      }
    }))

  it('keeps the withdraw fields once set, and refuses half a withdrawal', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = w.rates.GBP
      const half = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set withdrawn_at = now() where id = ${id}`),
      )
      expect((half as { cause?: { constraint?: string } }).cause?.constraint).toBe(
        'fx_rates_withdrawn_together',
      )
      await tx.execute(sql`update fx_rates set withdrawn_at = now(),
        withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Wrong' where id = ${id}`)
      for (const set of [
        sql`withdrawn_at = null, withdrawn_by_user_id = null, withdraw_reason = null`,
        sql`withdraw_reason = 'Rewritten'`,
        sql`withdrawn_at = now() + interval '1 day'`,
        sql`rate = 1, version = 2`,
      ]) {
        const e = await refused(tx, (t) =>
          t.execute(sql`update fx_rates set ${set} where id = ${id}`),
        )
        expect(guardDetail(e).detail, why(e)).toBe('withdrawn')
      }
    }))

  it('freezes the note of a rate a run used, and never takes a version bump with a withdrawal', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const runId = await run(tx, w)
      await input(tx, w, runId, 1, gbpUnit(w))
      const note = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set note = 'later', version = 2 where id = ${w.rates.GBP}`),
      )
      expect(guardDetail(note).detail, why(note)).toBe('used')
      const bumped = await refused(tx, (t) =>
        t.execute(sql`update fx_rates set withdrawn_at = now(), version = 2,
          withdrawn_by_user_id = ${w.org.owner.id}, withdraw_reason = 'Wrong'
          where id = ${w.rates.GBP}`),
      )
      expect(guardDetail(bumped).detail, why(bumped)).toBe('withdraw_changes')
    }))

  it('deletes an unused live rate, and has truncate guards on all three tables', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.execute(sql`delete from fx_rates where id = ${w.rates.GBP}`)
      expect(await rateRow(tx, w.org.id, w.rates.GBP)).toBeNull()
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['fx_rates', 'fx_revaluations', 'fx_revaluation_lines']),
      )
    }))
})

describe('0105 the entry says exactly what refunds-payable inputs do', T, () => {
  it('posts a sale unit against 7110', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await attempt(tx, w, (x) => [gbpUnit(x)], [
        saleLine(w, cr, '15000.00', w.sale),
        dr(w.unrealised, '15000.00'),
      ])
      expect(e, why(e)).toBeUndefined()
    }))

  it('posts one offset per currency, never a single netted one', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const inputs = [
        saleLine(w, cr, '15000.00', w.sale),
        saleLine(w, dr, '50000.00', w.second, { currency: 'USD' }),
      ]
      const units = (x: W) => [gbpUnit(x), usdUnit(x)]
      const netted = await attempt(tx, w, units, [...inputs, cr(w.unrealised, '35000.00')])
      notExact(netted, 'one netted offset')
      const each = await attempt(tx, w, units, [
        ...inputs,
        dr(w.unrealised, '15000.00'),
        cr(w.unrealised, '50000.00'),
      ])
      expect(each, why(each)).toBeUndefined()
    }))

  it('takes no offset for a currency that nets to nothing, and no line for an unmoved unit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const up = gbpUnit(w)
      const down: Unit = { ...up, sale: w.third, carrying: '-1990000.00' }
      const still: Unit = { currency: 'USD', balance: '10.00', carrying: '14000.00' }
      const moved = [saleLine(w, cr, '15000.00', w.sale), saleLine(w, dr, '15000.00', w.third)]
      const padded = await attempt(tx, w, () => [up, down, still], [
        ...moved,
        dr(w.unrealised, '1.00'),
        cr(w.unrealised, '1.00'),
      ])
      notExact(padded, 'offsets for a nil net')
      const exact = await attempt(tx, w, () => [up, down, still], moved)
      expect(exact, why(exact)).toBeUndefined()
    }))

  it.each([
    ['the other sale', (w: W) => ({ subscriptionId: w.third })],
    ['another buyer', (w: W) => ({ contactId: w.chidi.id })],
    ['no project', () => ({ projectId: null })],
    ['another rate date', () => ({ fxRateDate: '2026-12-30' })],
    ['another rate', () => ({ fxRate: '1975.000001' })],
    ['another source', () => ({ fxRateSource: 'bank' as const })],
  ])('refuses a line naming %s', (name, change) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await attempt(tx, w, (x) => [gbpUnit(x)], [
        saleLine(w, cr, '15000.00', w.sale, { more: change(w) }),
        dr(w.unrealised, '15000.00'),
      ])
      notExact(e, name)
    }),
  )

  it('refuses the wrong sides, realised FX as the offset, and a changed unit left out', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const one = (x: W) => [gbpUnit(x)]
      notExact(
        await attempt(tx, w, one, [
          saleLine(w, dr, '15000.00', w.sale),
          cr(w.unrealised, '15000.00'),
        ]),
        'sides swapped',
      )
      notExact(
        await attempt(tx, w, one, [
          saleLine(w, cr, '15000.00', w.sale),
          dr(w.realised, '15000.00'),
        ]),
        'offset on 7100',
      )
      notExact(
        await attempt(tx, w, (x) => [gbpUnit(x), usdUnit(x)], [
          saleLine(w, cr, '15000.00', w.sale),
          dr(w.unrealised, '15000.00'),
        ]),
        'USD unit left out',
      )
    }))

  it('refuses a sale of another company, and a buyer’s input on a bank account', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const e = await refused(tx, async (t) => {
        const { rows } = await t.execute<{ id: string }>(sql`
          insert into fx_revaluations (organization_id, entity_id, kind, revalued_on,
            posted_by_user_id)
          values (${w.org.id}, ${w.parkview.id}, 'month_end', ${DEC}, ${w.org.owner.id})
          returning id`)
        await t.execute(sql`
          insert into fx_revaluation_lines (organization_id, entity_id, revaluation_id, position,
            account_id, currency, subscription_id, currency_balance, carrying_ngn, fx_rate_id,
            fx_rate, fx_rate_source, fx_rate_date, new_ngn, difference_ngn)
          values (${w.org.id}, ${w.parkview.id}, ${rows[0]?.id}, 1, ${w.payable}, 'GBP', ${w.sale},
            -1000, -1960000, ${w.rates.GBP}, 1975, 'cbn_official', ${DEC}, -1975000, -15000)`)
      })
      expect(isGuardViolation(e, 'fx_revaluation_lines_check'), why(e)).toBe(true)
      expect(guardDetail(e).detail).toBe('sale')
    }))
})

describe('0106 a sale’s input is in the sale’s currency, for its buyer and project', T, () => {
  const inputRefused = async (tx: DbOrTx, w: W, u: Unit) => {
    const runId = await run(tx, w)
    return refused(tx, (t) => input(t, w, runId, 1, u))
  }

  it('refuses a GBP input on a USD sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await inputRefused(tx, w, { ...gbpUnit(w), sale: w.second })
      expect(isGuardViolation(e, 'fx_revaluation_lines_check'), why(e)).toBe(true)
      expect(guardDetail(e).detail).toBe('sale_currency')
    }))

  it.each([
    ['another buyer', (w: W) => ({ contact: w.chidi.id })],
    ['another project', (w: W) => ({ project: w.pv.id })],
  ])('refuses an input naming %s than the sale’s', (_name, change) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await inputRefused(tx, w, { ...gbpUnit(w), ...change(w) })
      expect(isGuardViolation(e, 'fx_revaluation_lines_check'), why(e)).toBe(true)
      expect(guardDetail(e).detail).toBe('sale_dimensions')
    }),
  )

  it('takes the sale’s own currency, buyer and project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const runId = await run(tx, w)
      await input(tx, w, runId, 1, gbpUnit(w))
      await input(tx, w, runId, 2, usdUnit(w))
      const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from fx_revaluation_lines where revaluation_id = ${runId}`)
      expect(rows[0]?.n).toBe(2)
    }))
})

describe('0105 the start run', T, () => {
  const startUnit = (w: W, rateId: string): Unit => ({
    ...gbpUnit(w),
    rateId,
    rateDate: START,
  })
  const startRate = (tx: DbOrTx, w: W) =>
    addRateRow(tx, w.org, { currency: 'GBP', date: START, rate: '1975' })

  it('posts against 3200 dated the start, and never against 7110', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = await startRate(tx, w)
      const line = saleLine(w, cr, '15000.00', w.sale, { date: START })
      const o = { kind: 'start' as const, on: START }
      const units = (x: W) => [startUnit(x, id)]
      notExact(await attempt(tx, w, units, [line, dr(w.unrealised, '15000.00')], o), 'on 7110')
      const ok = await attempt(tx, w, units, [line, dr(w.equity, '15000.00')], o)
      expect(ok, why(ok)).toBeUndefined()
    }))

  it('refuses a start run posted as a month-end source', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const e = await refused(tx, async (t) => {
        const runId = await run(t, w, 'start', START)
        await entry(t, w, runId, [dr(w.equity, '1.00'), cr(w.unrealised, '1.00')])
      })
      expect(isGuardViolation(e, 'fx_revaluations_posted'), why(e)).toBe(true)
    }))

  it('dates an opening revaluation entry the start only, and a month-end one never', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const lines = [dr(w.equity, '1.00'), cr(w.unrealised, '1.00')]
      const late = await refused(tx, (t) =>
        entry(t, w, w.org.id, lines, { kind: 'start', on: DEC }),
      )
      expect(isGuardViolation(late, 'ledger_before_start'), why(late)).toBe(true)
      const onStart = await refused(tx, (t) => entry(t, w, w.org.id, lines, { on: START }))
      expect(isGuardViolation(onStart, 'ledger_before_start'), why(onStart)).toBe(true)
    }))
})

describe('0105 nothing is added to a committed run', T, () => {
  async function committedRun(tx: DbOrTx, w: W) {
    const runId = await run(tx, w)
    await input(tx, w, runId, 1, gbpUnit(w))
    await entry(tx, w, runId, [saleLine(w, cr, '15000.00', w.sale), dr(w.unrealised, '15000.00')])
    await settle(tx)
    return runId
  }

  it('refuses a late input the posted entry doesn’t say', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const runId = await committedRun(tx, w)
      const e = await refused(tx, (t) => input(t, w, runId, 2, usdUnit(w)))
      expect(e, 'a second input committed against an entry that never posted it').toBeDefined()
    }))

  it('refuses a second entry for the same run', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const runId = await committedRun(tx, w)
      const e = await refused(tx, (t) =>
        entry(t, w, runId, [saleLine(w, cr, '15000.00', w.sale), dr(w.unrealised, '15000.00')]),
      )
      expect(e).toBeDefined()
    }))
})

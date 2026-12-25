import { type TrialBalance, type TrialBalanceInput, trialBalanceInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { cr, dr, START, writeEntry } from '../ledger.test-world'
import { accountLines } from './account-ledger'
import { trialBalance } from './trial-balance'
import { type RawViewsWorld, rawViewsWorld } from './views.test-world'

// The trial balance (Finance slice 4 plan §9 "Trial balance", decision 0072): opening, movement
// and closing per account as at a day; the year rolled on read at the organization's financial
// year start (income and costs open at zero, earlier years' result inside retained earnings);
// the books' first day; Year to date or This month; accounts with a balance or all; and a company
// whose books haven't started.

const TIMEOUT = { timeout: 120_000 }

/** Victoria's year: rent ₦1,000 in Dec 2026, marketing ₦300 in Dec, rent ₦500 in Jan 2027. */
async function yearWorld(tx: DbOrTx) {
  const w = await rawViewsWorld(tx)
  const bank = { collectionAccountId: w.wema }
  const rent = await w.accountId('4200')
  const marketing = await w.accountId('6100')
  const post = (entryDate: string, lines: Parameters<typeof writeEntry>[2]['lines']) =>
    writeEntry(tx, w.org, { entityId: w.victoria.id, entryDate, lines })
  await post('2026-12-10', [dr(w.wemaChild, '1000.00', bank), cr(rent, '1000.00')])
  await post('2026-12-15', [dr(marketing, '300.00'), cr(w.wemaChild, '300.00', bank)])
  await post('2027-01-05', [dr(w.wemaChild, '500.00', bank), cr(rent, '500.00')])
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const tb = (input: Omit<TrialBalanceInput, 'entityId'>) =>
    trialBalance(ctx, trialBalanceInput.parse({ entityId: w.victoria.id, ...input }))
  return { ...w, ctx, tb, rent, marketing }
}

const byCode = (tb: TrialBalance) =>
  Object.fromEntries(
    tb.items.map((r) => [
      r.account.code,
      [r.opening, r.debits, r.credits, r.closing, r.earlierYears] as const,
    ]),
  )

async function fyStarts(tx: DbOrTx, w: RawViewsWorld, month: number) {
  await tx.execute(
    sql`update organizations set financial_year_start_month = ${month} where id = ${w.org.id}`,
  )
}

describe('trial balance', TIMEOUT, () => {
  it('rolls the year on read: income and costs open at zero, the result joins retained earnings', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const jan = await w.tb({ asAt: '2027-01-31' })
      expect(jan).toMatchObject({ yearStart: '2027-01-01', from: '2027-01-01', balanced: true })
      expect(byCode(jan)).toEqual({
        '1100-01': ['700.00', '500.00', '0.00', '1200.00', null],
        '3100': ['-700.00', '0.00', '0.00', '-700.00', '-700.00'],
        '4200': ['0.00', '0.00', '500.00', '-500.00', null],
      })
      expect(jan.totals).toEqual({
        openingDr: '700.00',
        openingCr: '700.00',
        debits: '500.00',
        credits: '500.00',
        closingDr: '1200.00',
        closingCr: '1200.00',
      })
    }))

  it('opens on the day after the books start when the start falls in the period', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const dec = await w.tb({ asAt: '2026-12-31' })
      expect(dec).toMatchObject({ yearStart: '2026-01-01', from: '2026-12-01', balanced: true })
      expect(byCode(dec)).toEqual({
        '1100-01': ['0.00', '1000.00', '300.00', '700.00', null],
        '4200': ['0.00', '0.00', '1000.00', '-1000.00', null],
        '6100': ['0.00', '300.00', '0.00', '300.00', null],
      })
    }))

  it('keeps the opening entry as movement as at the books’ first day', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const equity = await w.accountId('3200')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: START,
        sourceType: 'opening_balance',
        event: 'posted',
        lines: [dr(w.wemaChild, '9000.00', { collectionAccountId: w.wema }), cr(equity, '9000.00')],
      })
      const atStart = await w.tb({ asAt: START })
      expect(atStart.from).toBe('2026-01-01')
      expect(byCode(atStart)).toEqual({
        '1100-01': ['0.00', '9000.00', '0.00', '9000.00', null],
        '3200': ['0.00', '0.00', '9000.00', '-9000.00', null],
      })
      const after = await w.tb({ asAt: '2026-12-31' })
      expect(byCode(after)['3200']).toEqual(['-9000.00', '0.00', '0.00', '-9000.00', null])
      expect(byCode(after)['1100-01']).toEqual(['9000.00', '1000.00', '300.00', '9700.00', null])
    }))

  it('reads a financial year starting in April', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      await fyStarts(tx, w, 4)
      const jan = await w.tb({ asAt: '2027-01-31', period: 'month' })
      expect(jan).toMatchObject({ yearStart: '2026-04-01', from: '2027-01-01', balanced: true })
      expect(byCode(jan)['4200']).toEqual(['-1000.00', '0.00', '500.00', '-1500.00', null])
      expect(byCode(jan)['6100']).toEqual(['300.00', '0.00', '0.00', '300.00', null])
      // Nothing earlier than April 2026 to roll: retained earnings has nothing to show.
      expect(byCode(jan)['3100']).toBeUndefined()
    }))

  it('reads This month from the month’s first day', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const dec = await w.tb({ asAt: '2026-12-20', period: 'month' })
      expect(dec.from).toBe('2026-12-01')
      expect(byCode(dec)['1100-01']).toEqual(['0.00', '1000.00', '300.00', '700.00', null])
    }))

  it('hides only all-zero rows, and lists every account switched on with show all', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const some = await w.tb({ asAt: '2026-12-31' })
      const all = await w.tb({ asAt: '2026-12-31', show: 'all' })
      expect(some.total).toBe(3)
      expect(all.total).toBeGreaterThan(30)
      expect(all.items.find((r) => r.account.code === '3010')).toMatchObject({
        opening: '0.00',
        closing: '0.00',
      })
      expect(all.totals).toEqual(some.totals)
      const page = await w.tb({ asAt: '2026-12-31', show: 'all', page: 2, pageSize: 10 })
      expect(page.items.map((r) => r.account.code)).toEqual(
        all.items.slice(10, 20).map((r) => r.account.code),
      )
    }))

  it('shows each foreign account’s closing in its own money', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const fx = { fxRate: '1960.000000', fxRateSource: 'cbn_official' as const }
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-20',
        lines: [
          dr(w.gbpChild, '24696000.00', {
            ...fx,
            fxRateDate: '2026-12-20',
            currency: 'GBP',
            currencyAmount: '12600.00',
            collectionAccountId: w.gbp,
          }),
          cr(await w.accountId('3010'), '24696000.00'),
        ],
      })
      const dec = await w.tb({ asAt: '2026-12-31' })
      expect(dec.items.find((r) => r.account.code === '1150-01')).toMatchObject({
        closing: '24696000.00',
        currencyClosing: { code: 'GBP', amount: '12600.00' },
      })
      expect(dec.items.find((r) => r.account.code === '1100-01')?.currencyClosing).toBeNull()
    }))

  it.each([
    ['2026-12-31', 'year'],
    ['2027-01-31', 'year'],
    ['2027-01-31', 'month'],
  ] as const)('closes each account where its account ledger closes, %s by %s', (asAt, period) =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const tb = await w.tb({ asAt, period })
      for (const row of tb.items) {
        const ledger = await accountLines(w.ctx, {
          entityId: w.victoria.id,
          accountId: row.account.id,
          from: tb.from,
          to: tb.asAt,
          page: 1,
          pageSize: 50,
        })
        expect([row.account.code, ledger.opening.ngn, ledger.closing.ngn]).toEqual([
          row.account.code,
          row.opening,
          row.closing,
        ])
      }
    }),
  )

  it('resets income at the year start inside a period that crosses it, on every page', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const read = async (code: string, page: number, pageSize: number) =>
        accountLines(w.ctx, {
          entityId: w.victoria.id,
          accountId: await w.accountId(code),
          from: '2026-12-01',
          to: '2027-01-31',
          page,
          pageSize,
        })
      const rent = await read('4200', 1, 50)
      expect(rent.items.map((l) => [l.entryDate, l.balance.ngn])).toEqual([
        ['2026-12-10', '-1000.00'],
        ['2027-01-05', '-500.00'],
      ])
      expect([rent.opening.ngn, rent.debits, rent.credits, rent.closing.ngn]).toEqual([
        '0.00',
        '0.00',
        '1500.00',
        '-500.00',
      ])
      const second = await read('4200', 2, 1)
      expect(second.items.map((l) => l.balance.ngn)).toEqual(['-500.00'])
      const retained = await read('3100', 1, 50)
      expect([retained.opening.ngn, retained.closing.ngn, retained.items]).toEqual([
        '0.00',
        '-700.00',
        [],
      ])
      const marketing = await read('6100', 1, 50)
      expect(marketing.items.map((l) => l.balance.ngn)).toEqual(['300.00'])
      expect(marketing.closing.ngn).toBe('0.00')
    }))

  it('gives no rows, only the status, for a company whose books haven’t started', () =>
    withRollback(async (tx) => {
      const w = await yearWorld(tx)
      const tb = await trialBalance(
        w.ctx,
        trialBalanceInput.parse({ entityId: w.parkview.id, asAt: '2026-12-31', show: 'all' }),
      )
      expect(tb).toMatchObject({
        items: [],
        total: 0,
        balanced: true,
        companyName: 'Parkview Homes Ltd',
        books: { state: 'not_started' },
      })
    }))
})

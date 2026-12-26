import { type TrialBalance, type TrialBalanceInput, trialBalanceInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { contextFor, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, START, writeEntry } from '../ledger.test-world'
import { accountLines } from './account-ledger'
import { trialBalance } from './trial-balance'
import { rawViewsWorld } from './views.test-world'

// Edges of the trial balance and account ledger (decision 0072): the days either side of a year
// start and of the books' start, a leap February, a loss carried over two years, two companies
// sharing one chart, an archived company, and pages past the end.

const TIMEOUT = { timeout: 120_000 }

async function world(tx: DbOrTx) {
  const w = await rawViewsWorld(tx)
  const rent = await w.accountId('4200')
  const marketing = await w.accountId('6100')
  const equity = await w.accountId('3200')
  const prepay = await w.accountId('1240')
  const post = (
    entryDate: string,
    lines: Parameters<typeof writeEntry>[2]['lines'],
    entityId = w.victoria.id,
  ) => writeEntry(tx, w.org, { entityId, entryDate, lines })
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const tb = (input: Omit<TrialBalanceInput, 'entityId'>, entityId = w.victoria.id) =>
    trialBalance(ctx, trialBalanceInput.parse({ entityId, ...input }))
  const ledger = (accountId: string, from: string, to: string, page = 1, pageSize = 50) =>
    accountLines(ctx, { entityId: w.victoria.id, accountId, from, to, page, pageSize })
  return { ...w, rent, marketing, equity, prepay, post, ctx, tb, ledger }
}

const row = (tb: TrialBalance, code: string) => {
  const r = tb.items.find((i) => i.account.code === code)
  return r ? [r.opening, r.debits, r.credits, r.closing] : null
}

const zeroTotals = {
  openingDr: '0.00',
  openingCr: '0.00',
  debits: '0.00',
  credits: '0.00',
  closingDr: '0.00',
  closingCr: '0.00',
}

describe('trial balance edges', TIMEOUT, () => {
  it('is empty and balanced the day before the books start, even with show all', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: START,
        sourceType: 'opening_balance',
        lines: [dr(w.prepay, '10.00'), cr(w.equity, '10.00')],
      })
      const some = await w.tb({ asAt: '2026-11-29' })
      expect(some).toMatchObject({ items: [], total: 0, balanced: true, totals: zeroTotals })
      const all = await w.tb({ asAt: '2026-11-29', show: 'all' })
      expect(all.totals).toEqual(zeroTotals)
      expect(all.items.every((r) => r.closing === '0.00' && r.opening === '0.00')).toBe(true)
    }))

  it('moves income into retained earnings between 31 December and 1 January', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-31', [dr(w.prepay, '100.01'), cr(w.rent, '100.01')])
      const eve = await w.tb({ asAt: '2026-12-31' })
      expect(eve.yearStart).toBe('2026-01-01')
      expect(row(eve, '4200')).toEqual(['0.00', '0.00', '100.01', '-100.01'])
      expect(row(eve, '3100')).toBeNull()
      const newYear = await w.tb({ asAt: '2027-01-01' })
      expect(newYear.yearStart).toBe('2027-01-01')
      expect(row(newYear, '4200')).toBeNull()
      expect(row(newYear, '3100')).toEqual(['-100.01', '0.00', '0.00', '-100.01'])
      expect(newYear.totals.closingCr).toBe(eve.totals.closingCr)
    }))

  it('rolls an April year between 31 March and 1 April', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.execute(
        sql`update organizations set financial_year_start_month = 4 where id = ${w.org.id}`,
      )
      await w.post('2027-03-31', [dr(w.prepay, '7.00'), cr(w.rent, '7.00')])
      await w.post('2027-04-01', [dr(w.prepay, '3.00'), cr(w.rent, '3.00')])
      const march = await w.tb({ asAt: '2027-03-31' })
      expect(march.yearStart).toBe('2026-04-01')
      expect(row(march, '4200')).toEqual(['0.00', '0.00', '7.00', '-7.00'])
      const april = await w.tb({ asAt: '2027-04-01' })
      expect(april).toMatchObject({ yearStart: '2027-04-01', from: '2027-04-01' })
      expect(row(april, '4200')).toEqual(['0.00', '0.00', '3.00', '-3.00'])
      expect(row(april, '3100')).toEqual(['-7.00', '0.00', '0.00', '-7.00'])
    }))

  it('brings forward the old year’s balance when the year turns at a page boundary', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-31', [dr(w.prepay, '100.00'), cr(w.rent, '100.00')])
      await w.post('2027-01-02', [dr(w.prepay, '30.00'), cr(w.rent, '30.00')])
      const second = await w.ledger(w.rent, '2026-12-01', '2027-01-31', 2, 1)
      // The line before the page is 31 Dec's, before the roll; the page's line starts again.
      expect(second.broughtForward).toEqual({
        balance: { ngn: '-100.00', currency: null },
        entryDate: '2026-12-31',
      })
      expect(second.items.map((l) => l.balance.ngn)).toEqual(['-30.00'])
      expect((await w.ledger(w.rent, '2026-12-01', '2027-01-31', 1, 1)).broughtForward).toBeNull()
    }))

  it('counts 29 February in a leap month and nothing from 1 March', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2028-01-31', [dr(w.prepay, '1.00'), cr(w.equity, '1.00')])
      await w.post('2028-02-29', [dr(w.prepay, '2.00'), cr(w.equity, '2.00')])
      await w.post('2028-03-01', [dr(w.prepay, '4.00'), cr(w.equity, '4.00')])
      const feb = await w.tb({ asAt: '2028-02-29', period: 'month' })
      expect(feb.from).toBe('2028-02-01')
      expect(row(feb, '1240')).toEqual(['1.00', '2.00', '0.00', '3.00'])
    }))

  it('carries two years of losses as one debit in retained earnings', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-10', [dr(w.marketing, '500.00'), cr(w.prepay, '500.00')])
      await w.post('2027-06-10', [dr(w.marketing, '200.00'), cr(w.prepay, '200.00')])
      await w.post('2027-06-11', [dr(w.prepay, '50.00'), cr(w.rent, '50.00')])
      const third = await w.tb({ asAt: '2028-01-31' })
      expect(third.items.find((r) => r.account.code === '3100')).toMatchObject({
        opening: '650.00',
        closing: '650.00',
        earlierYears: '650.00',
      })
      expect(third.balanced).toBe(true)
    }))

  it('keeps totals on a page past the end', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-10', [dr(w.prepay, '9.00'), cr(w.equity, '9.00')])
      const past = await w.tb({ asAt: '2026-12-31', page: 3, pageSize: 2 })
      expect(past).toMatchObject({ items: [], total: 2, balanced: true })
      expect(past.totals).toMatchObject({ closingDr: '9.00', closingCr: '9.00' })
    }))

  it('never mixes two companies that post to the same account', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      await w.post('2026-12-10', [dr(w.prepay, '11.00'), cr(w.equity, '11.00')])
      await w.post('2026-12-10', [dr(w.prepay, '22.00'), cr(w.equity, '22.00')], w.parkview.id)
      const victoria = await w.tb({ asAt: '2026-12-31' })
      const parkview = await w.tb({ asAt: '2026-12-31' }, w.parkview.id)
      expect(victoria.totals.closingDr).toBe('11.00')
      expect(parkview.totals.closingDr).toBe('22.00')
      const own = await w.ledger(w.prepay, '2026-12-01', '2026-12-31')
      expect(own).toMatchObject({ total: 1, closing: { ngn: '11.00' }, debits: '11.00' })
    }))

  it('stays readable for an archived company, export included', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-10', [dr(w.prepay, '5.00'), cr(w.equity, '5.00')])
      await tx.execute(sql`update entities set status = 'archived', archived_at = now()
        where id = ${w.victoria.id}`)
      expect((await w.tb({ asAt: '2026-12-31' })).totals.closingDr).toBe('5.00')
      const c = clientAs(tx, w.org.owner).client.accounting
      const file = await c.ledger.export({
        entityId: w.victoria.id,
        accountId: w.prepay,
        from: '2026-12-01',
        to: '2026-12-31',
      })
      expect(await file.text()).toContain('"Closing balance",5.00')
    }))
})

describe('account ledger edges', TIMEOUT, () => {
  it('lists nothing past the last page but keeps the count, opening and closing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-09', [dr(w.prepay, '4.00'), cr(w.equity, '4.00')])
      await w.post('2026-12-10', [dr(w.prepay, '6.00'), cr(w.equity, '6.00')])
      const past = await w.ledger(w.prepay, '2026-12-10', '2026-12-31', 2, 1)
      expect(past).toMatchObject({
        items: [],
        total: 1,
        opening: { ngn: '4.00' },
        closing: { ngn: '10.00' },
        debits: '6.00',
        credits: '0.00',
      })
    }))

  it('brings the balance through a day with no lines', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.post('2026-12-09', [dr(w.prepay, '4.00'), cr(w.equity, '4.00')])
      await w.post('2026-12-11', [dr(w.prepay, '6.00'), cr(w.equity, '6.00')])
      const quiet = await w.ledger(w.prepay, '2026-12-10', '2026-12-10')
      expect(quiet).toMatchObject({
        items: [],
        total: 0,
        opening: { ngn: '4.00' },
        closing: { ngn: '4.00' },
      })
    }))

  it('refuses a page size over 100', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        clientAs(tx, w.org.owner).client.accounting.ledger.accountLines({
          entityId: w.victoria.id,
          accountId: w.prepay,
          from: '2026-12-01',
          to: '2026-12-31',
          pageSize: 101,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

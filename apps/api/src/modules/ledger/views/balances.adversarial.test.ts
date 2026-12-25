import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, START, writeEntry } from '../ledger.test-world'
import { rawViewsWorld } from './views.test-world'

// Attacks on bank balances and Cash (decision 0073): archived accounts with and without money,
// two companies and an overdraft, kobo sums, foreign money that nets to nothing, the Lagos day,
// another organization's ids mixed in, and a stopped catch-up.

const TIMEOUT = { timeout: 120_000 }

async function world(tx: DbOrTx) {
  const w = await rawViewsWorld(tx)
  const equity = await w.accountId('3200')
  const move = (amount: string, entryDate = '2026-12-10') =>
    writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      entryDate,
      lines: [dr(w.wemaChild, amount, { collectionAccountId: w.wema }), cr(equity, amount)],
    })
  const pounds = (ngn: string, amount: string, rate: string, side: typeof dr = dr) => {
    const other = side === dr ? cr : dr
    return writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      lines: [
        side(w.gbpChild, ngn, {
          currency: 'GBP',
          currencyAmount: amount,
          fxRate: rate,
          fxRateSource: 'cbn_official',
          fxRateDate: '2026-12-15',
          collectionAccountId: w.gbp,
        }),
        other(equity, ngn),
      ],
    })
  }
  const archive = (id: string) =>
    tx.execute(sql`update collection_accounts set archived_at = now(),
      archived_by_user_id = ${w.org.owner.id} where id = ${id}`)
  const client = clientAs(tx, w.org.owner).client
  const cash = async () => (await client.finance.overview({})).cash
  return { ...w, equity, move, pounds, archive, client, cash }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('bank balances and Cash edges', TIMEOUT, () => {
  it('counts an archived account while it holds money', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.move('250.00')
      await w.archive(w.wema)
      expect(await w.cash()).toMatchObject({ amountNgn: '250.00', accounts: 2 })
    }))

  it('leaves an emptied archived account out of the count', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.archive(w.wema)
      await w.archive(w.gbp)
      expect(await w.cash()).toMatchObject({ amountNgn: '0.00', accounts: 0, byCurrency: [] })
    }))

  it('adds kobo exactly and shows an overdraft as a negative', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.move('0.10')
      await w.move('0.20')
      expect((await w.cash())?.amountNgn).toBe('0.30')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(w.equity, '1.00'), cr(w.wemaChild, '1.00', { collectionAccountId: w.wema })],
      })
      expect((await w.cash())?.amountNgn).toBe('-0.70')
    }))

  it('drops a currency line that nets to nothing but keeps its naira difference', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.pounds('1960.00', '1.00', '1960.000000')
      await w.pounds('1900.00', '-1.00', '1900.000000', cr)
      expect(await w.cash()).toMatchObject({ amountNgn: '60.00', byCurrency: [] })
      const out = await w.client.finance.collectionAccounts.balances({ ids: [w.gbp] })
      expect(out.items[0]?.balance).toEqual({
        ngn: '60.00',
        currency: { code: 'GBP', amount: '0.00' },
      })
    }))

  it('orders companies by cash and totals their sum', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      // Parkview's bank account gets its ledger account when the children are added.
      const { addBankChildren } = await import('../bank-children')
      await addBankChildren(tx, { organizationId: w.org.id, userId: null, name: 'Vento' })
      const access = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${w.access}`)
      await w.move('100.00')
      await writeEntry(tx, w.org, {
        entityId: w.parkview.id,
        lines: [
          dr(access.rows[0]?.id ?? '', '900.50', { collectionAccountId: w.access }),
          cr(w.equity, '900.50'),
        ],
      })
      const cash = await w.cash()
      expect(cash?.amountNgn).toBe('1000.50')
      expect(cash?.byEntity.map((e) => [e.name, e.amountNgn, e.accounts])).toEqual([
        ['Parkview Homes Ltd', '900.50', 1],
        ['Victoria Gardens Dev. Ltd', '100.00', 2],
      ])
      const one = await w.client.finance.home({ entityId: w.parkview.id })
      expect(one.cash).toMatchObject({ amountNgn: '900.50', byEntity: [] })
    }))

  it('takes today as the Lagos day, 00:30 on 1 January while UTC is still December', () =>
    withRollback(async (tx) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-31T23:30:00Z'))
      const w = await world(tx)
      await w.move('10.00', '2027-01-01')
      await w.move('99.00', '2027-01-02')
      const out = await w.client.finance.collectionAccounts.balances({ ids: [w.wema] })
      expect(out.items[0]).toMatchObject({
        balance: { ngn: '10.00' },
        lastEntryOn: '2027-01-01',
      })
      expect((await w.cash())?.amountNgn).toBe('10.00')
    }))

  it('answers only for my own accounts when another organization’s id is mixed in', () =>
    withRollback(async (tx) => {
      const theirs = await world(tx)
      await theirs.move('5000.00')
      const mine = await world(tx)
      await mine.move('7.00')
      const out = await mine.client.finance.collectionAccounts.balances({
        ids: [theirs.wema, mine.wema, theirs.access],
      })
      expect(out.items.map((i) => [i.collectionAccountId, i.balance.ngn])).toEqual([
        [mine.wema, '7.00'],
      ])
      expect(out.notStarted).toEqual([])
      expect((await mine.cash())?.amountNgn).toBe('7.00')
    }))

  it('flags a stopped catch-up as stopped', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update books_settings set catch_up_finished_at = null,
        catch_up_total = 9, catch_up_done = 4, catch_up_stopped_at = now(),
        catch_up_stop = '{"label":"RCT-1","message":"x"}'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await w.cash())?.unfinished).toEqual([
        {
          entityId: w.victoria.id,
          name: 'Victoria Gardens Dev. Ltd',
          state: 'stopped',
          done: 4,
          total: 9,
        },
      ])
    }))
})

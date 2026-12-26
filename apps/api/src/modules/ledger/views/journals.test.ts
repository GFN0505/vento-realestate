import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { cr, DAY, dr, ledgerWorld, START, type TestEntry, writeEntry } from '../ledger.test-world'
import { BEFORE } from '../openings/books-start.test-world'
import { listJournals, parseSearch } from './journals'
import { viewsWorld } from './views.test-world'

// Journals (Finance slice 4 plan §9 "Journals and entry"), through the router as Tunde
// (Finance): the started company's five entries, each source's label and link, both sorts, the
// reference search, the chips and their counts, the period and its refusal, and a company whose
// books haven't started.

const TIMEOUT = { timeout: 120_000 }

/** How many statements `run` sends, transactions included (they become savepoints here). */
async function queriesOf(tx: DbOrTx, run: (db: DbOrTx) => Promise<unknown>): Promise<number> {
  let n = 0
  const counted: DbOrTx = new Proxy(tx, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if ((property === 'execute' || property === 'select') && typeof value === 'function') {
        return (...args: unknown[]) => {
          n += 1
          return (value as (...a: unknown[]) => unknown).apply(target, args)
        }
      }
      if (property === 'transaction') return (fn: (t: DbOrTx) => unknown) => fn(counted)
      return value
    },
  })
  await run(counted)
  return n
}

describe('journals list', TIMEOUT, () => {
  it('lists entries by entry date, newest first, with each source, both sides and the amounts', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const list = await w.viewer(w.tunde.user).list({ entityId: w.victoria.id })
      expect(list).toMatchObject({ page: 1, pageSize: 50, total: 5, notAReference: false })
      expect(list.books).toMatchObject({
        companyName: 'Victoria Gardens Dev. Ltd',
        state: 'ready',
        ledgerStartOn: w.S,
      })
      expect(
        list.items.map((e) => [e.number, e.entryDate, e.source.label, e.totalNgn, e.foreign]),
      ).toEqual([
        ['JE-0005', TODAY, 'Receipt RCT-0001', '1000000.00', []],
        ['JE-0004', TODAY, 'Receipt RCT-0002', '2000000.00', []],
        [
          'JE-0003',
          TODAY,
          'Receipt RCT-0003',
          '24696000.00',
          [{ currency: 'GBP', amount: '12600.00' }],
        ],
        ['JE-0002', TODAY, 'Receipt RCT-0002', '2000000.00', []],
        ['JE-0001', w.S, 'Opening balances', '150000000.00', []],
      ])
      const [, mirror, , original, opening] = list.items
      expect(original?.reversedBy).toEqual({ id: mirror?.id, number: 'JE-0004', on: TODAY })
      expect(mirror?.reverses).toEqual({ id: original?.id, number: 'JE-0002', on: TODAY })
      expect(original?.source.target).toEqual({ kind: 'receipt', receiptId: w.caught.receiptId })
      expect(opening?.source.target).toEqual({ kind: 'opening_balances', entityId: w.victoria.id })
      expect([original?.debit, original?.credit]).toEqual([
        { code: '1100-01', name: 'Wema Bank ··6789', more: 0 },
        { code: '2200', name: 'Buyer money held', more: 0 },
      ])
      // Cr 3200 and Cr 2200: the first credit and one more account.
      expect(opening?.credit).toEqual({ code: '3200', name: 'Opening balance equity', more: 1 })
      expect(list.counts).toEqual({
        all: 5,
        receipts: 4,
        refunds: 0,
        goods: 0,
        openings: 1,
        manual: 0,
      })
    }))

  it('sorts by the order posted and pages', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const posted = await j.list({ entityId: w.victoria.id, sort: 'posted', pageSize: 2, page: 2 })
      expect(posted.items.map((e) => e.number)).toEqual(['JE-0003', 'JE-0002'])
      expect(posted.total).toBe(5)
    }))

  it('finds entries by JE, RCT or SUB number, and says how to search otherwise', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const numbers = async (q: string) =>
        (await j.list({ entityId: w.victoria.id, q })).items.map((e) => e.number)
      expect(await numbers('JE-0003')).toEqual(['JE-0003'])
      expect(await numbers('je 3')).toEqual(['JE-0003'])
      expect(await numbers('RCT-0002')).toEqual(['JE-0004', 'JE-0002'])
      // SUB-0001 (A-02): its opening line in JE-0001 and its covered reversal.
      expect(await numbers('SUB-0001')).toEqual(['JE-0005', 'JE-0001'])
      expect(await numbers('RCT-0999')).toEqual([])
      const odd = await j.list({ entityId: w.victoria.id, q: 'Adaeze' })
      expect(odd).toMatchObject({ items: [], total: 0, notAReference: true })
    }))

  it('narrows by source chip and period, counting each chip in the period', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const j = w.viewer(w.tunde.user)
      const openings = await j.list({ entityId: w.victoria.id, source: 'openings' })
      expect(openings.items.map((e) => e.number)).toEqual(['JE-0001'])
      expect(openings.counts.all).toBe(5)
      const today = await j.list({ entityId: w.victoria.id, from: TODAY, to: TODAY })
      expect(today.total).toBe(4)
      expect(today.counts).toEqual({
        all: 4,
        receipts: 4,
        refunds: 0,
        goods: 0,
        openings: 0,
        manual: 0,
      })
      const old = await j.list({ entityId: w.victoria.id, to: BEFORE })
      expect(old).toMatchObject({ items: [], total: 0, notAReference: false })
    }))

  it('refuses a period whose start is after its end', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      await expect(
        w.viewer(w.tunde.user).list({ entityId: w.victoria.id, from: TODAY, to: BEFORE }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'The start of the period is after its end.',
        data: { reason: 'period_order' },
      })
    }))

  it('says a company’s books haven’t started, with no entries', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const list = await w.viewer(w.tunde.user).list({ entityId: w.parkview.id })
      expect(list).toMatchObject({ items: [], total: 0 })
      expect(list.books).toMatchObject({ state: 'not_started', catchUp: null, ledgerStartOn: null })
    }))

  it('runs the same queries for a page of one receipt entry as for a page of four (no N+1)', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      const page = (pageSize: number) =>
        queriesOf(tx, (db) =>
          listJournals(
            { ...ctx, db },
            { entityId: w.victoria.id, source: 'receipts', page: 1, pageSize, sort: 'date' },
          ),
        )
      expect(await page(4)).toBe(await page(1))
    }))

  it('reads a page mixing six source types with at most one more query per type', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const a = await w.accountId('1240')
      const b = await w.accountId('3200')
      const entry = (sourceType: TestEntry['sourceType'], event: TestEntry['event']) =>
        writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          sourceType,
          event,
          sourceId: randomUUID(),
          entryDate: sourceType?.startsWith('opening') ? START : DAY,
          lines: [dr(a, '100.00'), cr(b, '100.00')],
        })
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const list = (input: Partial<Parameters<typeof listJournals>[1]>) =>
        queriesOf(tx, (db) =>
          listJournals(
            { ...ctx, db },
            { entityId: w.victoria.id, page: 1, pageSize: 50, sort: 'date', ...input },
          ),
        )
      // A manual journal has no source table: the page's fixed cost.
      await entry('manual_journal', 'posted')
      const fixed = await list({})
      for (const [type, event] of [
        ['receipt', 'recorded'],
        ['refund', 'due'],
        ['refund_payment', 'paid'],
        ['grn', 'received'],
        ['opening_position', 'imported'],
        ['opening_balance', 'posted'],
      ] as const) {
        await entry(type, event)
        await entry(type, event)
      }
      expect(await list({})).toBeLessThanOrEqual(fixed + 6)
    }))
})

describe('search parsing', () => {
  it('reads the four references in any case, with or without the dash and zeros', () => {
    expect(parseSearch('rct-0031')).toEqual({ kind: 'receipt', number: 31 })
    expect(parseSearch('GRN 3')).toEqual({ kind: 'grn', number: 3 })
    expect(parseSearch(' SUB-0142 ')).toEqual({ kind: 'subscription', number: 142 })
    expect(parseSearch('JE-0214')).toEqual({ kind: 'je', number: 214 })
    expect(parseSearch(undefined)).toEqual({ kind: 'none' })
    expect(parseSearch('')).toEqual({ kind: 'none' })
    expect(parseSearch('JE-0000')).toEqual({ kind: 'invalid' })
    expect(parseSearch('INV-0001')).toEqual({ kind: 'invalid' })
    expect(parseSearch('RCT-0031x')).toEqual({ kind: 'invalid' })
  })
})

import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { accountLines } from './account-ledger'
import { rawViewsWorld, viewsWorld } from './views.test-world'

// The account ledger (Finance slice 4 plan §9 "Running balance"), through the router as Tunde
// (Finance): Wema ··6789 from the books' start to today gives the same balance per line on any
// page size; the GBP account runs in pounds beside the naira; the summary's opening, closing,
// debits and credits; an account never on in the company; another company's bank account; and
// the period's refusal.

const TIMEOUT = { timeout: 120_000 }

describe('account ledger', TIMEOUT, () => {
  it('gives every line the same running balance on page sizes 1, 2 and 50', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const wema = await w.wemaChild()
      const ledger = clientAs(tx, w.tunde.user).client.accounting.ledger
      const read = async (pageSize: number) => {
        const out: [string, string, string][] = []
        for (let page = 1; ; page++) {
          const p = await ledger.accountLines({
            entityId: w.victoria.id,
            accountId: wema,
            from: w.S,
            to: TODAY,
            page,
            pageSize,
          })
          // Each later page is headed by the balance the page before ended on, and its date.
          const before = out.at(-1)
          expect(p.broughtForward?.balance.ngn ?? null).toBe(before ? before[2] : null)
          out.push(
            ...p.items.map(
              (l) => [l.number, l.source.label, l.balance.ngn] as [string, string, string],
            ),
          )
          if (page * pageSize >= p.total) return { out, last: p }
        }
      }
      const [one, two, fifty] = [await read(1), await read(2), await read(50)]
      expect(one.out).toEqual(fifty.out)
      expect(two.out).toEqual(fifty.out)
      expect(fifty.out).toEqual([
        ['JE-0001', 'Opening balances', '150000000.00'],
        ['JE-0002', 'Receipt RCT-0002', '152000000.00'],
        // A reversal's source names the receipt (Finance slice 4 PR 3); its description says reversal.
        ['JE-0004', 'Receipt RCT-0002', '150000000.00'],
        ['JE-0005', 'Receipt RCT-0001', '149000000.00'],
      ])
      expect(fifty.last).toMatchObject({
        total: 4,
        account: { code: '1100-01', name: 'Wema Bank ··6789', currency: null, on: true },
        opening: { ngn: '0.00', currency: null },
        closing: { ngn: '149000000.00', currency: null },
        debits: '152000000.00',
        credits: '3000000.00',
        books: { state: 'ready' },
      })
    }))

  it('opens on the day after the start with the opening entry brought forward', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const p = await clientAs(tx, w.tunde.user).client.accounting.ledger.accountLines({
        entityId: w.victoria.id,
        accountId: await w.wemaChild(),
        from: addDays(w.S, 1),
        to: TODAY,
        page: 2,
        pageSize: 2,
      })
      expect(p.opening.ngn).toBe('150000000.00')
      expect(p.items.map((l) => [l.number, l.debit, l.credit, l.balance.ngn])).toEqual([
        ['JE-0005', '0.00', '1000000.00', '149000000.00'],
      ])
      expect(p.broughtForward).toEqual({
        balance: { ngn: '150000000.00', currency: null },
        entryDate: TODAY,
      })
    }))

  it('runs a foreign bank account in its own currency beside the naira', () =>
    withRollback(async (tx) => {
      const w = await viewsWorld(tx)
      const p = await clientAs(tx, w.tunde.user).client.accounting.ledger.accountLines({
        entityId: w.victoria.id,
        accountId: await w.gbpAccount(),
        from: w.S,
        to: TODAY,
      })
      expect(p.account).toMatchObject({ currency: 'GBP', on: true })
      expect(p.items).toHaveLength(1)
      expect(p.items[0]).toMatchObject({
        number: 'JE-0003',
        debit: '24696000.00',
        currency: 'GBP',
        currencyAmount: '12600.00',
        fx: { rate: '1960.000000' },
        balance: { ngn: '24696000.00', currency: { code: 'GBP', amount: '12600.00' } },
      })
      expect(p.closing).toEqual({
        ngn: '24696000.00',
        currency: { code: 'GBP', amount: '12600.00' },
      })
    }))

  it('names each line’s sale and keeps many lines on one day in JE and line order', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const bank = { collectionAccountId: w.wema }
      const prepay = await w.accountId('1240')
      const equity = await w.accountId('3200')
      const day = '2026-12-12'
      // Entry 1 writes two Wema lines, entry 2 one: ledger order is (JE, position) within the day.
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: day,
        lines: [dr(w.wemaChild, '10.00', bank), dr(w.wemaChild, '5.00', bank), cr(equity, '15.00')],
      })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-11',
        lines: [dr(prepay, '1.00'), cr(w.wemaChild, '1.00', bank)],
      })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: day,
        lines: [dr(prepay, '2.00'), cr(w.wemaChild, '2.00', bank)],
      })
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const all = await accountLines(ctx, {
        entityId: w.victoria.id,
        accountId: w.wemaChild,
        from: '2026-12-01',
        to: '2026-12-31',
        page: 1,
        pageSize: 50,
      })
      expect(all.items.map((l) => [l.entryDate, l.number, l.balance.ngn])).toEqual([
        ['2026-12-11', 'JE-0002', '-1.00'],
        ['2026-12-12', 'JE-0001', '9.00'],
        ['2026-12-12', 'JE-0001', '14.00'],
        ['2026-12-12', 'JE-0003', '12.00'],
      ])
      const third = await accountLines(ctx, {
        entityId: w.victoria.id,
        accountId: w.wemaChild,
        from: '2026-12-01',
        to: '2026-12-31',
        page: 3,
        pageSize: 1,
      })
      expect(third.items.map((l) => [l.number, l.debit, l.balance.ngn])).toEqual([
        ['JE-0001', '5.00', '14.00'],
      ])
    }))

  it('lists nothing for an account never on in the company, and says so', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const prepay = await w.accountId('1240')
      // Raw: as if 1240 had never been switched on for Parkview (no activation row).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`delete from ledger_account_companies
        where organization_id = ${w.org.id} and entity_id = ${w.parkview.id}
          and account_id = ${prepay}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const p = await accountLines(ctx, {
        entityId: w.parkview.id,
        accountId: prepay,
        from: '2026-12-01',
        to: '2026-12-31',
        page: 1,
        pageSize: 50,
      })
      expect(p).toMatchObject({
        items: [],
        total: 0,
        account: { code: '1240', on: false },
        books: { state: 'not_started' },
      })
      expect(p.opening.ngn).toBe('0.00')
    }))

  it('answers not found for another company’s bank account', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const ctx = await contextFor(tx, w.org.owner, w.org)
      await expect(
        accountLines(ctx, {
          entityId: w.parkview.id,
          accountId: w.wemaChild,
          from: '2026-12-01',
          to: '2026-12-31',
          page: 1,
          pageSize: 50,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses a period whose start is after its end', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      await expect(
        clientAs(tx, w.org.owner).client.accounting.ledger.accountLines({
          entityId: w.victoria.id,
          accountId: w.wemaChild,
          from: '2026-12-31',
          to: '2026-12-01',
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'The start of the period is after its end.',
      })
    }))
})

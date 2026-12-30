import { randomUUID } from 'node:crypto'
import { addDays, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { reverseGoods } from '@/modules/projects/goods.service'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createPurchaseOrder,
  createVendor,
  setOverride,
  startBooks,
  type TestOrg,
} from '@/test/factories'
import { cr, dr, ledgerWorld, writeEntry } from '../../ledger.test-world'
import { monthEndOf, postingWorld } from '../../posting.test-world'
import { closeChecklistOf } from '../checklist-read'

// The close checklist's edges (Finance slice 6 plan §5 "Checklist", §9): differences of both
// signs, the span's last day against the next month's first, features off, other companies and
// organizations never counted, and the records' side after reversals.

const T = { timeout: 90_000 }
const DEC = '2026-12-31'
const JAN1 = '2027-01-01'

async function checklist(tx: DbOrTx, org: TestOrg, entityId: string, through: string) {
  return closeChecklistOf(await contextFor(tx, org.owner, org), { entityId, through })
}
type List = Awaited<ReturnType<typeof checklist>>
const item = (list: List, key: string) => list.items.find((i) => i.key === key)
const states = (list: List) => Object.fromEntries(list.items.map((i) => [i.key, i.state]))

async function codeOf(tx: DbOrTx, org: TestOrg, code: string) {
  const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${org.id} and code = ${code}`)
  const id = rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

describe('balances that should be nil', T, () => {
  it('counts a line dated the month’s last day and not one dated the next day', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const prepaid = await w.accountId('1240')
      for (const [entryDate, amount] of [
        [DEC, '100.00'],
        [JAN1, '7.00'],
      ] as const) {
        await writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          entryDate,
          lines: [dr(prepaid, amount), cr(await w.accountId('2290'), amount)],
        })
        await writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          entryDate,
          lines: [dr(prepaid, amount), cr(await w.accountId('3200'), amount)],
        })
      }
      const dec = await checklist(tx, w.org, w.victoria.id, DEC)
      expect(item(dec, 'suspense')).toMatchObject({ amount: '100.00' })
      expect(item(dec, 'opening_equity')).toMatchObject({ amount: '100.00' })
      const jan = await checklist(tx, w.org, w.victoria.id, '2027-01-31')
      expect(item(jan, 'suspense')).toMatchObject({ amount: '107.00' })
      expect(item(jan, 'opening_equity')).toMatchObject({ amount: '107.00' })
    }))

  it('keeps a debit balance’s sign, and is done once opposite lines cancel to nil', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const prepaid = await w.accountId('1240')
      const suspense = await w.accountId('2290')
      const post = (lines: Parameters<typeof writeEntry>[2]['lines']) =>
        writeEntry(tx, w.org, { entityId: w.victoria.id, lines })
      await post([dr(suspense, '0.01'), cr(prepaid, '0.01')])
      const open = await checklist(tx, w.org, w.victoria.id, DEC)
      expect(item(open, 'suspense')).toMatchObject({ state: 'open', amount: '-0.01' })
      await post([dr(prepaid, '0.01'), cr(suspense, '0.01')])
      const done = await checklist(tx, w.org, w.victoria.id, DEC)
      expect(item(done, 'suspense')).toMatchObject({ state: 'done', amount: '0.00' })
    }))

  it('never counts another company’s or another organization’s lines', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const other = await ledgerWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      for (const [world, entityId] of [
        [w, w.parkview.id],
        [other, other.victoria.id],
      ] as const) {
        const prepaid = await world.accountId('1240')
        for (const code of ['2290', '3200']) {
          await writeEntry(tx, world.org, {
            entityId,
            lines: [dr(prepaid, '900.00'), cr(await world.accountId(code), '900.00')],
          })
        }
      }
      await writeEntry(tx, other.org, {
        entityId: other.victoria.id,
        lines: [
          dr(await other.accountId('1240'), '900.00'),
          cr(await other.accountId('2120'), '900.00', {
            contactId: other.vendor.id,
            projectId: other.project.id,
          }),
        ],
      })
      const list = await checklist(tx, w.org, w.victoria.id, DEC)
      expect(list).toMatchObject({ open: 0, done: 13 })
    }))
})

describe('control accounts that are out both ways', T, () => {
  const THROUGH = monthEndOf(TODAY)

  async function twoSales(tx: DbOrTx) {
    const w = await postingWorld(tx)
    const first = await w.paidSale('A-02')
    const second = await w.paidSale('A-03')
    const prepaid = await codeOf(tx, w.org, '1240')
    /** A manual line on a control account for the sale; `side` is the control account's. */
    const off = async (sub: string, code: string, side: 'debit' | 'credit', amount: string) => {
      const s = await w.saleOf(sub)
      const dims = { subscriptionId: sub, contactId: s.contactId, projectId: s.projectId }
      const account = await codeOf(tx, w.org, code)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: TODAY,
        lines:
          side === 'credit'
            ? [dr(prepaid, amount), cr(account, amount, dims)]
            : [dr(account, amount, dims), cr(prepaid, amount)],
      })
    }
    const list = () => checklist(tx, w.org, w.victoria.id, THROUGH)
    return { w, first, second, off, list }
  }

  it('lists two sales out by opposite amounts, totalled without cancelling', () =>
    withRollback(async (tx) => {
      const x = await twoSales(tx)
      await x.off(x.first, '2200', 'credit', '250000.00')
      await x.off(x.second, '2200', 'debit', '250000.00')
      expect(item(await x.list(), 'buyer_money')).toMatchObject({
        state: 'open',
        count: 2,
        amount: '500000.00',
        detail: "2 sales differ from payments' record · ₦500,000.00",
      })
      expect(
        item(await x.list(), 'buyer_money')
          ?.rows.map((r) => r.amount)
          .sort(),
      ).toEqual(['-250000.00', '250000.00'])
    }))

  it('stays open for one sale whose 2200 and 2210 differences cancel', () =>
    withRollback(async (tx) => {
      const x = await twoSales(tx)
      await x.off(x.first, '2200', 'debit', '1000.00')
      await x.off(x.first, '2210', 'credit', '1000.00')
      expect(item(await x.list(), 'buyer_money')).toMatchObject({
        state: 'open',
        count: 1,
        // |held| + |charges|: money on the wrong account never nets to nothing.
        amount: '2000.00',
      })
    }))

  it('lists two refunds out by opposite amounts', () =>
    withRollback(async (tx) => {
      const x = await twoSales(tx)
      await x.w.endWithRefund(x.first, 'cancelled')
      await x.w.endWithRefund(x.second, 'cancelled')
      await x.off(x.first, '2220', 'credit', '10.00')
      await x.off(x.second, '2220', 'debit', '10.00')
      expect(item(await x.list(), 'refunds_payable')).toMatchObject({ count: 2, amount: '20.00' })
      expect(item(await x.list(), 'buyer_money')?.state).toBe('done')
    }))

  it('stays done after a part-paid refund and a pound sale’s refund', () =>
    withRollback(async (tx) => {
      const x = await twoSales(tx)
      const { refundId } = await x.w.endWithRefund(x.first, 'cancelled')
      await x.w.pay(x.w.aisha.user, refundId, '1000000.01')
      const gbp = await x.w.paidSale('C-01', { fx: '1960.123457' })
      await x.w.endWithRefund(gbp, 'cancelled')
      const list = await x.list()
      expect(item(list, 'buyer_money')?.state).toBe('done')
      expect(item(list, 'refunds_payable')?.state).toBe('done')
    }))

  it('stays done while a receipt is held for review, and after a receipt is reversed', () =>
    withRollback(async (tx) => {
      const x = await twoSales(tx)
      await x.w.record(x.w.tunde.user, x.first, '5000000.00', { method: 'cash', reference: null })
      const wrong = await x.w.record(x.w.tunde.user, x.second, '1000000.00', { reference: 'W-1' })
      await x.w.reverseRule()
      const asked = await x.w.client(x.w.tunde.user).client.finance.receipts.reverse({
        id: wrong.receipt.id,
        reason: 'wrong_amount',
        note: 'Counted twice',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      await x.w.client(x.w.aisha.user).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'approve',
      })
      expect(item(await x.list(), 'buyer_money')).toMatchObject({ state: 'done', count: 0 })
    }))

  it('leaves the sales checks out with Sales off, and nothing else', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'sales', enabled: false })
      const list = await checklist(tx, w.org, w.victoria.id, DEC)
      expect(list.items.map((i) => i.key)).toEqual([
        'aml_holds',
        'suspense',
        'goods_unbilled',
        'wht_to_remit',
        'revaluation',
        'trade_payables',
        'wht_payable',
        'goods_not_billed',
        'construction_cost',
        'opening_equity',
        'between_companies',
      ])
      expect(list).toMatchObject({ total: 11, done: 11 })
    }))

  it('leaves the goods checks out with Procurement off', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await setOverride(tx, w.org, {
        kind: 'release',
        key: 'projects.procurement',
        enabled: false,
      })
      const list = await checklist(tx, w.org, w.victoria.id, DEC)
      // Vendor bills and Taxes need only the ledger: their checks stay (no deliveries, so done).
      expect(list.total).toBe(11)
      expect(item(list, 'goods_not_billed')).toBeUndefined()
      expect(item(list, 'construction_cost')).toBeUndefined()
    }))
})

describe('goods received and construction cost', T, () => {
  async function site(tx: DbOrTx) {
    const w = await procurementWorld(tx)
    const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
      status: 'approved',
      lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
    })
    const now = afterApproval(po)
    const day = lagosTodayIso(now)
    const lines = [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }]
    const list = (through: string) => checklist(tx, w.org, w.victoria.id, through)
    const reverse = async (id: string, at: Date) =>
      reverseGoods(await w.ctxOf(w.kunle.user), { id, reason: 'Wrong PO' }, at)
    return { w, po, now, day, lines, list, reverse }
  }

  it('agrees after a delivery is received and reversed since the start', () =>
    withRollback(async (tx) => {
      const x = await site(tx)
      await startBooks(tx, x.w.org, x.w.victoria.id, { startOn: addDays(x.day, -40) })
      const got = await receive(x.w, x.po, { lines: x.lines })
      await x.reverse(got.receipt.id, x.now)
      const list = await x.list(monthEndOf(x.day))
      expect(states(list)).toMatchObject({ goods_not_billed: 'done', construction_cost: 'done' })
    }))

  it('counts a reversal at 23:30 UTC on the last day in the next Lagos month', () =>
    withRollback(async (tx) => {
      const x = await site(tx)
      await startBooks(tx, x.w.org, x.w.victoria.id, { startOn: addDays(x.day, -40) })
      const got = await receive(x.w, x.po, { lines: x.lines })
      const end = monthEndOf(x.day)
      await x.reverse(got.receipt.id, new Date(`${end}T23:30:00Z`))
      for (const through of [end, monthEndOf(addDays(end, 1))]) {
        const list = await x.list(through)
        expect(states(list)).toMatchObject({ goods_not_billed: 'done', construction_cost: 'done' })
      }
    }))

  it('never counts a delivery reversed before the books started', () =>
    withRollback(async (tx) => {
      const x = await site(tx)
      const got = await receive(x.w, x.po, { lines: x.lines })
      await x.reverse(got.receipt.id, x.now)
      // Both days are on or before the start, so neither is in the opening balances' 2120.
      await startBooks(tx, x.w.org, x.w.victoria.id, { startOn: addDays(x.day, 1) })
      // Two days on, so the list is of a month after the start's even when that is a month end.
      const list = await x.list(monthEndOf(addDays(x.day, 2)))
      expect(item(list, 'goods_not_billed')).toMatchObject({ state: 'done', count: 0 })
    }))

  it('lists two vendors, and two projects, out by opposite amounts', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const second = await createVendor(tx, w.org, { name: 'Dangote Cement Plc' })
      const prepaid = await w.accountId('1240')
      const grni = await w.accountId('2120')
      const wip = await w.accountId('1420')
      const dims = (contactId: string) => ({ contactId, projectId: w.project.id })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(grni, '400.00', dims(w.vendor.id)), cr(grni, '400.00', dims(second.id))],
      })
      const { rows } = await tx.execute<{ id: string }>(sql`select id from project_phases
        where organization_id = ${w.org.id} and project_id = ${w.project.id} limit 1`)
      const onWip = { ...dims(w.vendor.id), phaseId: rows[0]?.id ?? '' }
      // A goods-received line on 1420 with no delivery behind it.
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        sourceType: 'grn',
        sourceId: randomUUID(),
        event: 'received',
        lines: [dr(wip, '75.00', onWip), cr(prepaid, '75.00')],
      })
      const list = await checklist(tx, w.org, w.victoria.id, DEC)
      expect(item(list, 'goods_not_billed')).toMatchObject({ count: 2, amount: '800.00' })
      expect(item(list, 'construction_cost')).toMatchObject({
        count: 1,
        amount: '75.00',
        rows: [{ amount: '75.00' }],
      })
    }))
})

describe('between companies', T, () => {
  async function pair(tx: DbOrTx, o: { parkviewStarted: boolean }) {
    const w = await ledgerWorld(tx)
    if (o.parkviewStarted) {
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
    }
    const prepaid = await w.accountId('1240')
    const dueFrom = await w.accountId('1710')
    const lend = (amount: string, entryDate = DEC) =>
      writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate,
        lines: [dr(dueFrom, amount, { counterpartyEntityId: w.parkview.id }), cr(prepaid, amount)],
      })
    const between = async () =>
      item(await checklist(tx, w.org, w.victoria.id, DEC), 'between_companies')
    return { w, lend, between }
  }

  it('is done with nothing between them, and ignores a line dated the next month', () =>
    withRollback(async (tx) => {
      const x = await pair(tx, { parkviewStarted: true })
      await x.lend('100.00', JAN1)
      expect(await x.between()).toMatchObject({ state: 'done', count: 0, amount: '0.00' })
    }))

  it('totals a difference leaning the other way as a positive amount', () =>
    withRollback(async (tx) => {
      const x = await pair(tx, { parkviewStarted: true })
      const prepaid = await x.w.accountId('1240')
      await writeEntry(tx, x.w.org, {
        entityId: x.w.parkview.id,
        entryDate: DEC,
        lines: [
          dr(prepaid, '300.00'),
          cr(await x.w.accountId('2510'), '300.00', { counterpartyEntityId: x.w.victoria.id }),
        ],
      })
      expect(await x.between()).toMatchObject({
        state: 'open',
        amount: '300.00',
        rows: [{ amount: '-300.00' }],
      })
    }))

  it('never says every pair agrees when the other company’s books have not started', () =>
    withRollback(async (tx) => {
      const x = await pair(tx, { parkviewStarted: false })
      await x.lend('500000.00')
      expect((await x.between())?.detail).not.toContain('Every pair agrees')
    }))
})

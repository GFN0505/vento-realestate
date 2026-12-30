import { addDays, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createMember,
  createPurchaseOrder,
  setOverride,
  startBooks,
  type TestOrg,
} from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { cr, dr, ledgerWorld, writeEntry } from '../../ledger.test-world'
import { monthEndOf, postingWorld } from '../../posting.test-world'
import { closeChecklistOf } from '../checklist-read'

// The close checklist (Finance slice 6 plan §5 "Checklist", §9 "Checklist"; decision 0076): each
// check done and open on its own fixture, from the ledger and the records as at the span's end,
// with its link; a late delivery is a note, never a difference; the pair check leaves the list
// with its feature.

const T = { timeout: 90_000 }
const DEC = '2026-12-31'

async function checklistAs(
  tx: DbOrTx,
  org: TestOrg,
  entityId: string,
  through: string,
  user = org.owner,
) {
  return closeChecklistOf(await contextFor(tx, user, org), { entityId, through })
}

/** An account's id by its code (the organization's chart). */
async function codeOf(tx: DbOrTx, org: TestOrg, code: string) {
  const result = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${org.id} and code = ${code}`)
  const id = result.rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

const item = (list: Awaited<ReturnType<typeof checklistAs>>, key: string) =>
  list.items.find((i) => i.key === key)

describe('the close checklist on empty books', T, () => {
  it('lists the thirteen items in the spec’s order, each done, with nothing to note', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const list = await checklistAs(tx, w.org, w.victoria.id, DEC)
      expect(list.items.map((i) => [i.key, i.state])).toEqual([
        ['aml_holds', 'done'],
        ['suspense', 'done'],
        ['goods_unbilled', 'done'],
        ['wht_to_remit', 'done'],
        ['revaluation', 'done'],
        ['buyer_money', 'done'],
        ['refunds_payable', 'done'],
        ['trade_payables', 'done'],
        ['wht_payable', 'done'],
        ['goods_not_billed', 'done'],
        ['construction_cost', 'done'],
        ['opening_equity', 'done'],
        ['between_companies', 'done'],
      ])
      expect(list).toMatchObject({
        span: { from: '2026-12-01', through: DEC, label: 'December 2026' },
        done: 13,
        total: 13,
        open: 0,
        late: { count: 0, amount: '0.00', rows: [] },
        waiting: [],
        waitingMore: 0,
      })
      expect(item(list, 'aml_holds')).toMatchObject({
        detail: 'Nothing received in December 2026 is held.',
        link: { kind: 'held_receipts', entityId: w.victoria.id },
      })
    }))

  it('is refused for a day that is not a month-end, and for books not started', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await expect(checklistAs(tx, w.org, w.victoria.id, '2026-12-30')).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'not_month_end' },
      })
      await expect(checklistAs(tx, w.org, w.parkview.id, DEC)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_not_started' },
      })
    }))

  it('leaves the pair check out when Intercompany is off', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.intercompany', enabled: false })
      const list = await checklistAs(tx, w.org, w.victoria.id, DEC)
      expect(list.total).toBe(12)
      expect(item(list, 'between_companies')).toBeUndefined()
    }))
})

describe('balances that should be nil', T, () => {
  it('shows suspense and opening balance equity as at the month-end, linking to their ledgers', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      const prepaid = await w.accountId('1240')
      const suspense = await w.accountId('2290')
      const equity = await w.accountId('3200')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(prepaid, '1250000.00'), cr(suspense, '250000.00'), cr(equity, '1000000.00')],
      })
      // After the month-end: not counted.
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2027-01-05',
        lines: [dr(prepaid, '5000.00'), cr(suspense, '5000.00')],
      })
      const list = await checklistAs(tx, w.org, w.victoria.id, DEC)
      expect(item(list, 'suspense')).toMatchObject({
        state: 'open',
        amount: '250000.00',
        detail: '₦250,000.00 on suspense at 31 Dec 2026',
        link: { kind: 'account_ledger', accountId: suspense, from: '2026-12-01', to: DEC },
      })
      expect(item(list, 'opening_equity')).toMatchObject({
        state: 'open',
        amount: '1000000.00',
        detail: '₦1,000,000.00 still on opening balance equity',
        link: { kind: 'account_ledger', accountId: equity },
      })
      expect(list).toMatchObject({ done: 11, open: 2, total: 13 })
    }))
})

describe('buyer money, AML holds and refunds', T, () => {
  const THROUGH = monthEndOf(TODAY)

  it('agree with payments for posted receipts, and a control-account line on 2200 shows the sale', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      let list = await checklistAs(tx, w.org, w.victoria.id, THROUGH)
      expect(item(list, 'buyer_money')).toMatchObject({ state: 'done', count: 0 })
      const held = await codeOf(tx, w.org, '2200')
      const prepaid = await codeOf(tx, w.org, '1240')
      const s = await w.saleOf(sub)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: TODAY,
        lines: [
          dr(prepaid, '250000.00'),
          cr(held, '250000.00', {
            subscriptionId: sub,
            contactId: s.contactId,
            projectId: s.projectId,
          }),
        ],
      })
      list = await checklistAs(tx, w.org, w.victoria.id, THROUGH)
      expect(item(list, 'buyer_money')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '250000.00',
        detail: "1 sale differs from payments' record · ₦250,000.00",
        rows: [{ label: 'SUB-0001', amount: '250000.00', subscriptionId: sub }],
        more: 0,
        link: { kind: 'account_ledger', accountId: held, accountCode: '2200' },
      })
    }))

  it('counts a receipt held for AML review in the month, not one outside it', () =>
    withRollback(async (tx) => {
      // Last month is checked too, so the books start 31 days before it ends (START, a month
      // back, can be last month's end itself).
      const lastMonthEnd = addDays(`${TODAY.slice(0, 8)}01`, -1)
      const w = await postingWorld(tx, { started: false })
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(lastMonthEnd, -31) })
      const sub = await w.paidSale('A-02')
      // Cash at the AML threshold is held for review as it's recorded.
      await w.record(w.tunde.user, sub, '5000000.00', { method: 'cash', reference: null })
      const list = await checklistAs(tx, w.org, w.victoria.id, THROUGH)
      expect(item(list, 'aml_holds')).toMatchObject({ state: 'open', count: 1 })
      expect(item(list, 'aml_holds')?.detail).toMatch(/^1 receipt held for AML review · ₦/)
      const before = await checklistAs(tx, w.org, w.victoria.id, lastMonthEnd)
      expect(item(before, 'aml_holds')).toMatchObject({ state: 'done', count: 0 })
    }))

  it('follows a sale ended with a refund: 2200 empties, 2220 holds the refund due', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      await w.endWithRefund(sub, 'cancelled')
      let list = await checklistAs(tx, w.org, w.victoria.id, THROUGH)
      expect(item(list, 'buyer_money')?.state).toBe('done')
      expect(item(list, 'refunds_payable')?.state).toBe('done')
      const refunds = await codeOf(tx, w.org, '2220')
      const prepaid = await codeOf(tx, w.org, '1240')
      const s = await w.saleOf(sub)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: TODAY,
        lines: [
          dr(refunds, '1000.00', {
            subscriptionId: sub,
            contactId: s.contactId,
            projectId: s.projectId,
          }),
          cr(prepaid, '1000.00'),
        ],
      })
      list = await checklistAs(tx, w.org, w.victoria.id, THROUGH)
      expect(item(list, 'refunds_payable')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '1000.00',
        rows: [{ label: 'SUB-0001', amount: '-1000.00' }],
      })
    }))
})

describe('goods received and construction cost', T, () => {
  async function site(tx: DbOrTx) {
    const w = await procurementWorld(tx)
    const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
      status: 'approved',
      lines: [
        { phase: 'substructure', quantity: '2000', rate: '9800' },
        { phase: 'superstructure', description: 'Blocks 9 inch', quantity: '500', rate: '1200' },
      ],
    })
    const day = lagosTodayIso(afterApproval(po))
    await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -40) })
    const lines = [
      { poLineId: po.lines[0]?.id ?? '', accepted: '1200' },
      { poLineId: po.lines[1]?.id ?? '', accepted: '500' },
    ]
    return { w, po, day, lines }
  }

  it('agree for a posted delivery; a manual 2120 line differs for its vendor and project', () =>
    withRollback(async (tx) => {
      const { w, po, day, lines } = await site(tx)
      await receive(w, po, { lines })
      const through = monthEndOf(day)
      let list = await checklistAs(tx, w.org, w.victoria.id, through)
      expect(item(list, 'goods_not_billed')).toMatchObject({ state: 'done' })
      expect(item(list, 'construction_cost')).toMatchObject({ state: 'done' })
      const grni = (
        await tx.execute<{ id: string }>(sql`select id from ledger_accounts
          where organization_id = ${w.org.id} and code = '2120'`)
      ).rows[0]?.id
      const prepaid = (
        await tx.execute<{ id: string }>(sql`select id from ledger_accounts
          where organization_id = ${w.org.id} and code = '1240'`)
      ).rows[0]?.id
      if (!grni || !prepaid) throw new Error('no accounts')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: day,
        lines: [
          dr(grni, '60000.00', { contactId: w.bua.id, projectId: w.vg.id }),
          cr(prepaid, '60000.00'),
        ],
      })
      list = await checklistAs(tx, w.org, w.victoria.id, through)
      expect(item(list, 'goods_not_billed')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '60000.00',
        rows: [{ label: expect.stringContaining(' · '), amount: '-60000.00' }],
      })
      // 1420 counts only goods received, so the manual line on 2120 doesn't move it.
      expect(item(list, 'construction_cost')?.state).toBe('done')
    }))

  it('notes a delivery posted after its locked month, and never counts it as a difference', () =>
    withRollback(async (tx) => {
      const { w, po, day, lines } = await site(tx)
      const locked = monthEndOf(day)
      await setLockForTest(tx, w.org, w.victoria.id, locked)
      const out = await receive(w, po, { lines })
      const list = await checklistAs(tx, w.org, w.victoria.id, locked)
      expect(item(list, 'goods_not_billed')?.state).toBe('done')
      expect(item(list, 'construction_cost')?.state).toBe('done')
      expect(list.late).toMatchObject({
        count: 1,
        amount: '12360000.00',
        rows: [
          {
            reference: out.receipt.reference,
            receivedOn: day,
            postedOn: addDays(locked, 1),
            amount: '12360000.00',
          },
        ],
      })
      // The month after: on 2120 and in construction cost, both agreeing.
      const next = await checklistAs(tx, w.org, w.victoria.id, monthEndOf(addDays(locked, 1)))
      expect(item(next, 'goods_not_billed')?.state).toBe('done')
      expect(item(next, 'construction_cost')?.state).toBe('done')
      expect(next.late.count).toBe(0)
    }))
})

describe('between companies', T, () => {
  it('a pair that differs is open; one with a company the viewer can’t see is unchecked', () =>
    withRollback(async (tx) => {
      const w = await ledgerWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: '2026-11-30' })
      const dueFrom = await w.accountId('1710')
      const prepaid = await w.accountId('1240')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(dueFrom, '500000.00', { counterpartyEntityId: w.parkview.id }),
          cr(prepaid, '500000.00'),
        ],
      })
      const list = await checklistAs(tx, w.org, w.victoria.id, DEC)
      expect(item(list, 'between_companies')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '500000.00',
        detail: '1 pair differs · ₦500,000.00',
        rows: [{ label: 'Parkview Homes Ltd', amount: '500000.00' }],
        link: { kind: 'between_companies', entityId: w.victoria.id, asAt: DEC },
      })
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const hers = await checklistAs(tx, w.org, w.victoria.id, DEC, kemi.user)
      expect(item(hers, 'between_companies')).toMatchObject({
        state: 'unchecked',
        amount: '0.00',
        rows: [],
        detail: "1 pair includes a company you can't see",
      })
      expect(hers.open).toBe(1)
    }))
})

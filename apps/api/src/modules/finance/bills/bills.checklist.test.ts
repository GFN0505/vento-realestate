import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { waitingJournals } from '@/modules/ledger/close/waiting'
import { cr, dr, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, setOverride } from '@/test/factories'
import { REASON, rulesWorld, sentAndApproved } from './bills.approve.test-world'
import type { BillsWorld } from './bills.test-world'

// The bills' close checks (Finance slice 8 plan §5 "Close checklist", §11 "checklist"): trade
// payables per vendor against open bills; goods received 60 days or more before the span's end
// that no approved bill clears; 2120's records less what approved bills cleared; a waiting bill
// dated in the month listed as waiting. Both checks leave with vendor bills.

const T = { timeout: 120_000 }
const DEC = '2026-12-31'
const FEB = '2027-02-28'

async function list(tx: DbOrTx, w: BillsWorld, through = DEC) {
  return closeChecklistOf(await contextFor(tx, w.org.owner, w.org), {
    entityId: w.victoria.id,
    through,
  })
}

const item = (l: Awaited<ReturnType<typeof list>>, key: string) =>
  l.items.find((i) => i.key === key)

describe('bills in the close checklist', () => {
  it('an approved bill: 2100 agrees with open bills and 2120 with its records', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await sentAndApproved(w, tx)
      const l = await list(tx, w)
      expect(l.items.map((i) => i.key)).toEqual([
        'aml_holds',
        'suspense',
        'goods_unbilled',
        'wht_to_remit',
        'revaluation',
        'buyer_money',
        'refunds_payable',
        'trade_payables',
        'wht_payable',
        'goods_not_billed',
        'construction_cost',
        'opening_equity',
        'between_companies',
      ])
      expect(item(l, 'trade_payables')).toMatchObject({
        state: 'done',
        detail: 'Trade payables agree with open bills.',
        link: { kind: 'bills', entityId: w.victoria.id },
      })
      expect(item(l, 'goods_not_billed')).toMatchObject({ state: 'done' })
      expect(item(l, 'goods_unbilled')).toMatchObject({ state: 'done', count: 0, link: null })
      // February: nothing on 2120 is older than 60 days and unbilled.
      expect(item(await list(tx, w, FEB), 'goods_unbilled')).toMatchObject({ state: 'done' })
    }),
  )

  it('a journal straight onto 2100 is a vendor that differs', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await sentAndApproved(w, tx)
      const ap = await w.accountId('2100')
      const cost = await w.accountId('1420')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-20',
        lines: [
          dr(cost, '80000.00', { projectId: w.project.id }),
          cr(ap, '80000.00', { contactId: w.bua.id }),
        ],
      })
      expect(item(await list(tx, w), 'trade_payables')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '80000.00',
        rows: [{ label: 'BUA Distributors Ltd', amount: '80000.00' }],
      })
    }),
  )

  it('a waiting bill: listed as waiting in the month and on its unbilled goods', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const file = await w.invoiceFile()
      const made = await w.client().finance.bills.create({ ...w.poBill(), invoiceFileId: file.id })
      await w.client().finance.bills.send({ id: made.id, version: made.version, reason: REASON })
      const dec = await list(tx, w)
      expect(dec.waiting).toContainEqual(
        expect.objectContaining({
          kind: 'bill',
          billId: made.id,
          description: 'Bill BILL-0001 · BUA Distributors Ltd',
          billNumber: 'BILL-0001',
          on: '2026-12-10',
        }),
      )
      expect(item(dec, 'goods_not_billed')).toMatchObject({ state: 'done' })
      const feb = item(await list(tx, w, FEB), 'goods_unbilled')
      expect(feb).toMatchObject({
        state: 'open',
        count: 2,
        amount: '19600000.00',
        detail: '2 deliveries over 60 days without a bill · ₦19,600,000.00',
      })
      expect(feb?.rows[0]?.label).toBe(
        `${w.grn1.reference} · BUA Distributors Ltd · 87 days · on BILL-0001, waiting for approval`,
      )
      // Both deliveries are on one PO: the item opens it, and each row names it too.
      expect(feb?.link).toEqual({
        kind: 'purchase_order',
        purchaseOrderId: w.po.id,
        reference: w.po.reference,
      })
      expect(feb?.rows.map((r) => r.purchaseOrderId)).toEqual([w.po.id, w.po.id])
    }),
  )

  it('counts waiting bills beyond the shown rows apart from journals', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      for (const invoiceNumber of ['BUA-INV-1', 'BUA-INV-2']) {
        const file = await w.invoiceFile()
        const made = await w
          .client()
          .finance.bills.create(
            w.poBill(
              { invoiceNumber, invoiceTotal: '10535000.00', invoiceFileId: file.id },
              { quantity: '1000' },
            ),
          )
        await w.client().finance.bills.send({ id: made.id, version: made.version, reason: REASON })
      }
      const span = { from: '2026-12-01', through: DEC }
      const out = await waitingJournals(tx, w.org.id, w.victoria.id, span, 1)
      expect(out.rows).toHaveLength(1)
      expect(out).toMatchObject({ more: 1, moreBills: 1 })
      expect((await list(tx, w)).waitingMoreBills).toBe(0)
    }),
  )

  it('a void after approval: both checks agree again in the month of the void', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const row = await w.billRow(id)
      await w
        .client(w.org.owner)
        .finance.bills.void({ id, version: row.version, reason: 'Typed against the wrong PO.' })
      const l = await list(tx, w)
      expect(item(l, 'trade_payables')).toMatchObject({ state: 'done' })
      expect(item(l, 'goods_not_billed')).toMatchObject({ state: 'done' })
    }),
  )

  it('leaves both checks out without vendor bills', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.vendor_bills', enabled: false })
      const keys = (await list(tx, w)).items.map((i) => i.key)
      expect(keys).not.toContain('trade_payables')
      expect(keys).not.toContain('goods_unbilled')
    }),
  )
})

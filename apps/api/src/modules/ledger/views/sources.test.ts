import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { reverseGoods } from '@/modules/projects/goods.service'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import { createPurchaseOrder, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { postingWorld } from '../posting.test-world'
import { describeSource, type SourceKey } from './sources'

// Each source's label and link (Finance slice 4 plan §5 "Sources", §9): the words for every
// type and event, a gone row, and goods received and refunds through their real services.

const ID = '01928f3c-0000-7000-8000-000000000001'
const key = (sourceType: SourceKey['sourceType'], event: SourceKey['event']): SourceKey => ({
  entryId: ID,
  sourceType,
  sourceId: ID,
  event,
})

describe('source words', () => {
  it('labels each source and event by its reference', () => {
    const sub = { id: ID, subscription_id: ID, sub_no: 98 }
    expect(describeSource(key('receipt', 'recorded'), { id: ID, number: 31 }).label).toBe(
      'Receipt RCT-0031',
    )
    expect(describeSource(key('receipt', 'reversed_covered'), { id: ID, number: 7 }).label).toBe(
      'Receipt RCT-0007',
    )
    expect(describeSource(key('refund', 'due'), sub).label).toBe('Refund due · SUB-0098')
    expect(describeSource(key('refund_payment', 'paid'), sub)).toEqual({
      label: 'Refund paid · SUB-0098',
      target: { kind: 'subscription', subscriptionId: ID },
    })
    const grn = { id: ID, reference: 'GRN-0003', purchase_order_id: ID }
    expect(describeSource(key('grn', 'reversed'), grn).label).toBe('Goods received GRN-0003')
    expect(describeSource(key('opening_position', 'imported'), sub).label).toBe(
      'Sales register import · SUB-0098',
    )
    expect(describeSource(key('opening_position', 'undone'), sub).label).toBe(
      'Sales register import undone · SUB-0098',
    )
    expect(
      describeSource(key('opening_balance', 'posted'), { id: ID, round: 2, entity_id: ID }).label,
    ).toBe('Opening balances adjustment 2')
    expect(describeSource(key('vendor_bill', 'voided'), { id: ID, number: 'BILL-0004' })).toEqual({
      label: 'Bill BILL-0004',
      target: { kind: 'vendor_bill', billId: ID },
    })
    expect(describeSource(key('manual_journal', 'posted'), undefined)).toEqual({
      label: 'Manual journal',
      target: null,
    })
  })

  it('words a gone row without a link', () => {
    expect(describeSource(key('opening_position', 'undone_covered'), undefined)).toEqual({
      label: 'Sales register import · removed by import undo',
      target: null,
    })
    expect(describeSource(key('receipt', 'recorded'), undefined)).toEqual({
      label: 'Record removed',
      target: null,
    })
  })
})

describe('sources through their services', { timeout: 120_000 }, () => {
  it('goods received and their reversal open the purchase order, and GRN search finds both', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
      })
      const day = lagosTodayIso(afterApproval(po))
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -30) })
      const out = await receive(w, po, {
        lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '1200' }],
      })
      await reverseGoods(await w.ctxOf(w.olumide.user), { id: out.receipt.id, reason: 'Wrong PO' })
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const list = await j.list({ entityId: w.victoria.id, q: out.receipt.reference })
      expect(list.items.map((e) => e.source.label)).toEqual([
        `Goods received ${out.receipt.reference}`,
        `Goods received ${out.receipt.reference}`,
      ])
      expect(list.items[1]?.source.target).toEqual({
        kind: 'purchase_order',
        purchaseOrderId: po.id,
        goodsReceiptId: out.receipt.id,
      })
      expect(list.counts).toMatchObject({ all: 2, goods: 2 })
    }))

  it('a refund due and its payment open the sale', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms({ percent: '15.00', clause: null }, { percent: '15.00', clause: null })
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000000.00')
      const j = clientAs(tx, w.tunde.user).client.accounting.journals
      const list = await j.list({ entityId: w.victoria.id, source: 'refunds' })
      expect(list.items.map((e) => e.source.label)).toEqual([
        expect.stringMatching(/^Refund paid · SUB-\d{4}$/),
        expect.stringMatching(/^Refund due · SUB-\d{4}$/),
      ])
      expect(list.items.map((e) => e.source.target)).toEqual([
        { kind: 'subscription', subscriptionId: sub },
        { kind: 'subscription', subscriptionId: sub },
      ])
    }))
})

import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { postingLinks, receipts, subscriptions } from '@/db/schema'
import { reverseGoods } from '@/modules/projects/goods.service'
import {
  afterApproval,
  type ProcurementWorld,
  procurementWorld,
  receive,
} from '@/modules/projects/procurement.test-world'
import {
  type RegisterWorld,
  registerWorld,
  soldRow,
  stage,
} from '@/modules/sales/register-import/register-import.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createPurchaseOrder } from '@/test/factories'
import { type PostingWorld, postingWorld } from '../posting.test-world'
import {
  backdate,
  builderLines,
  type Company,
  cover,
  lineText,
  sums,
  workedOutNow,
  writeWorkedOut,
} from './openings.test-world'
import { fingerprint, type RefundRow, refundLines, workedOutLines } from './worked-out'

// The four worked-out lines (Finance slice 3 plan §2, §9 "Worked out"; decision 0068), golden
// figures through the real services, each checked against what the slice 2 builders post over
// the covered keys: the opening 2200, 2210, 2220 and 2120 are what later postings clear.

const S = addDays(TODAY, -20)

async function reverse(w: PostingWorld, receiptId: string) {
  const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
    id: receiptId,
    reason: 'wrong_subscription',
    note: 'Wrong buyer',
  })
  if (out.status !== 'pending') throw new Error('expected pending')
  await w.client(w.aisha.user).client.approvals.decide({
    requestId: out.requestId,
    decision: 'approve',
  })
}

const victoria = (w: PostingWorld): Company => ({
  organizationId: w.org.id,
  entityId: w.victoria.id,
  startOn: S,
})

describe('buyer money held and refunds payable at the start', () => {
  it('counts receipts on or before the start at their own rates, leaves out reversed and refunded sales, and nets refund payments', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      await w.setTerms({ percent: '15.00', clause: null }, { percent: '15.00', clause: null })
      // Two NGN receipts on A-02: one 30 days before today (counted), one today (after the start).
      const naira = await w.offer('A-02', w.adaeze.id)
      const early = await w.record(w.tunde.user, naira, '10000000.00')
      await w.record(w.tunde.user, naira, '2000000.00', { reference: 'TRF-2' })
      await backdate(tx, 'receipts', { column: 'id', id: early.receipt.id }, addDays(TODAY, -30))
      // A GBP sale: £5,000 at ₦1,960 and £2,500 at ₦1,950, both before the start.
      const pound = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960.000000' } })
      const g1 = await w.record(w.tunde.user, pound, '5000.00', w.gbp('1960.000000'))
      const g2 = await w.record(w.tunde.user, pound, '2500.00', {
        ...w.gbp('1950.000000'),
        reference: 'TRF-G2',
      })
      for (const r of [g1, g2]) {
        await backdate(tx, 'receipts', { column: 'id', id: r.receipt.id }, addDays(TODAY, -25))
      }
      // C-01: ₦28,000,000 received, ended with 15% kept, ₦10,000,000 of ₦23,800,000 paid back.
      const ended = await w.paidSale('C-01')
      await w.record(w.tunde.user, ended, '2500000.00', { reference: 'TRF-C2' })
      const { refundId, endingId } = await w.endWithRefund(ended, 'cancelled')
      const paid = await w.pay(w.tunde.user, refundId, '10000000.00')
      const [sale] = await tx.select().from(subscriptions).where(eq(subscriptions.id, ended))
      for (const id of await receiptIdsOf(w, ended)) {
        await backdate(tx, 'receipts', { column: 'id', id }, addDays(TODAY, -28))
      }
      await backdate(
        tx,
        'subscription_endings',
        { column: 'id', id: endingId },
        addDays(TODAY, -27),
      )
      await backdate(
        tx,
        'refund_payments',
        { column: 'id', id: paid.payment.id },
        addDays(TODAY, -26),
      )
      // A-01: a receipt reversed on or before the start is left out entirely.
      const reversedSale = await w.paidSale('A-01')
      const [rev] = await receiptIdsOf(w, reversedSale)
      await reverse(w, rev ?? '')
      await backdate(tx, 'receipts', { column: 'id', id: rev ?? '' }, addDays(TODAY, -29))
      await backdate(
        tx,
        'receipt_reversals',
        { column: 'receipt_id', id: rev ?? '' },
        addDays(TODAY, -24),
      )
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      // Canonical order: by kind, then currency, sale and rate.
      expect(worked.lines.map(lineText)).toEqual([
        'Cr 2200 4875000.00 GBP 2500.00 @1950.000000',
        'Cr 2200 9800000.00 GBP 5000.00 @1960.000000',
        'Cr 2200 10000000.00',
        'Cr 2220 13800000.00',
      ])
      expect(worked.counts).toMatchObject({ buyer_money_held: 2, refunds_payable: 1 })
      expect(sale?.status).toBe('cancelled')
      expect(await writeWorkedOut(tx, { ...c, userId: w.org.owner.id }, worked.lines)).toBe(5)
      await cover(tx, c)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))

  it('fingerprints the lines in a canonical order and changes when a figure does', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const a = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, a, '10000000.00')
      await backdate(tx, 'receipts', { column: 'id', id: r.receipt.id }, addDays(TODAY, -30))
      const c = victoria(w)
      const first = await workedOutNow(tx, c)
      expect(fingerprint([...first.lines].reverse())).toBe(fingerprint(first.lines))
      expect(fingerprint(first.lines)).toMatch(/^[0-9a-f]{64}$/)
      const b = await w.offer('A-03', w.chidi.id)
      const r2 = await w.record(w.tunde.user, b, '1000000.00')
      await backdate(tx, 'receipts', { column: 'id', id: r2.receipt.id }, addDays(TODAY, -30))
      expect(fingerprint((await workedOutNow(tx, c)).lines)).not.toBe(fingerprint(first.lines))
    }))

  it('counts a legal fee on 2210 by the receipt’s split', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sub = await w.parkviewSaleWithFee()
      await w.record(w.tunde.user, sub, '29750000.00', { account: w.access })
      // Parkview's books were started by the helper; work its lines out as at today.
      const c = { organizationId: w.org.id, entityId: w.parkview.id, startOn: TODAY }
      const worked = await workedOutLines(tx, { ...c, countedGrnIds: [] })
      expect(worked.lines.map(lineText)).toEqual(['Cr 2200 25500000.00', 'Cr 2210 4250000.00'])
      expect(worked.counts).toMatchObject({ buyer_money_held: 1, buyer_charges_held: 1 })
    }))
})

async function receiptIdsOf(w: PostingWorld, subscriptionId: string) {
  const rows = await w.tx
    .select({ id: receipts.id })
    .from(receipts)
    .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.subscriptionId, subscriptionId)))
  return rows.map((r) => r.id)
}

describe('opening positions at the start', () => {
  async function importBefore(w: RegisterWorld) {
    const c = w.client()
    const jobId = await stage(c, w.vg.id, [soldRow(1), soldRow(2)])
    await c.sales.registerImport.check({ jobId })
    await c.sales.registerImport.commit({ jobId })
  }

  it('every opening imported before approval is counted and covered, whatever its as-at day', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await importBefore(w)
      const c = { organizationId: w.org.id, entityId: w.victoria.id, startOn: addDays(TODAY, -40) }
      const worked = await workedOutNow(tx, c)
      expect(worked.lines.map(lineText)).toEqual(['Cr 2200 40000000.00', 'Cr 2200 40000000.00'])
      const { written } = await cover(tx, c)
      expect(written['opening_position · imported']).toBe(2)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))
})

describe('goods received not billed at the start', () => {
  async function order(w: ProcurementWorld) {
    return createPurchaseOrder(w.tx, w.org, w.vg, w.bua, {
      status: 'approved',
      lines: [
        { phase: 'substructure', quantity: '2000', rate: '9800' },
        { phase: 'superstructure', description: 'Blocks 9 inch', quantity: '500', rate: '1200' },
      ],
    })
  }

  it('counts deliveries on or before the start per vendor and project, not one reversed by then, nor one recorded after the count', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await order(w)
      const day = lagosTodayIso(afterApproval(po))
      const line = (i: number, accepted: string) => ({ poLineId: po.lines[i]?.id ?? '', accepted })
      await receive(w, po, { lines: [line(0, '600')] })
      await receive(w, po, { lines: [line(1, '500')] })
      const gone = await receive(w, po, { lines: [line(0, '100')] })
      const ctx = await w.ctxOf(w.olumide.user)
      await reverseGoods(ctx, { id: gone.receipt.id, reason: 'Wrong PO' }, afterApproval(po))
      const c = { organizationId: w.org.id, entityId: w.victoria.id, startOn: day }
      const worked = await workedOutNow(tx, c)
      // 600 × ₦9,800 + 500 × ₦1,200
      expect(worked.lines.map(lineText)).toEqual(['Cr 2120 6480000.00'])
      expect(worked.lines[0]?.dims).toEqual({ projectId: w.vg.id, contactId: w.bua.id })
      expect(worked.counts.goods_not_billed).toBe(2)
      const { counted } = await cover(tx, c)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
      // Synced after the count: not in the frozen set, so not counted and not covered.
      const late = await receive(w, po, { lines: [line(0, '50')], receivedOn: day })
      const again = await workedOutLines(tx, { ...c, countedGrnIds: counted })
      expect(again.lines.map(lineText)).toEqual(['Cr 2120 6480000.00'])
      const links = await tx
        .select()
        .from(postingLinks)
        .where(
          and(
            eq(postingLinks.organizationId, w.org.id),
            eq(postingLinks.sourceId, late.receipt.id),
          ),
        )
      expect(links).toEqual([])
    }))
})

describe('refunds payable in a foreign currency', () => {
  const refund = (paid: string[]): RefundRow => ({
    id: 'f',
    subscription_id: 's',
    contact_id: 'c',
    project_id: 'p',
    currency: 'GBP',
    due: '100.01',
    fx_rate: '1960.500000',
    fx_rate_source: 'cbn_official',
    fx_rate_date: '2026-11-30',
    paid,
  })

  it('carries the remainder at the rate, and the builders’ kobo on its own zero-amount line', () => {
    // Due £100.01 → ₦196,069.61; two £33.33 paid → ₦65,343.47 each; the builders leave
    // ₦65,382.67 on 2220. £33.35 left at ₦1,960.50 is ₦65,382.68, so a ₦0.01 debit evens it.
    const { lines, refunds } = refundLines([refund(['33.33', '33.33'])])
    expect(refunds).toBe(1)
    expect(lines.map((l) => [l.side, l.ngn, l.amount, l.fx?.rate])).toEqual([
      ['credit', '65382.68', '33.35', '1960.500000'],
      ['debit', '0.01', '0.00', '1960.500000'],
    ])
    expect(lines.every((l) => l.dims.subscriptionId === 's' && l.currency === 'GBP')).toBe(true)
  })

  it('leaves only the kobo when the currency is paid in full, and nothing when nothing is left', () => {
    const paidUp = refundLines([refund(['33.33', '33.33', '33.35'])])
    // ₦196,069.61 − 2 × ₦65,343.47 − ₦65,382.68 = −₦0.01.
    expect(paidUp.lines.map((l) => [l.side, l.ngn, l.amount])).toEqual([['debit', '0.01', '0.00']])
    const naira = refundLines([
      {
        ...refund(['40.00']),
        currency: 'NGN',
        fx_rate: null,
        fx_rate_source: null,
        fx_rate_date: null,
      },
    ])
    expect(naira.lines.map((l) => [l.side, l.ngn, l.amount, l.fx])).toEqual([
      ['credit', '60.01', '60.01', null],
    ])
  })
})

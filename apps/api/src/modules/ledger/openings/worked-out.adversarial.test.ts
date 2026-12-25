import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { postingLinks, receipts } from '@/db/schema'
import { reverseGoods } from '@/modules/projects/goods.service'
import {
  afterApproval,
  type ProcurementWorld,
  procurementWorld,
  receive,
} from '@/modules/projects/procurement.test-world'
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
} from './openings.test-world'
import { workedOutLines } from './worked-out'

// The worked-out lines on the edges (Finance slice 3 plan §2, §9 "Worked out"; decision 0068):
// reversals on, either side of and a minute either side of the start's Lagos day; receipts and
// endings on S-1, S and S+1; partial, foreign and fully kept refunds; legal fees; deliveries
// reversed after the start; two companies and two organizations. Each is checked against what
// the slice 2 builders post over the covered keys, and the goldens are worked by hand.

const S = addDays(TODAY, -20)
const victoria = (w: PostingWorld, startOn = S): Company => ({
  organizationId: w.org.id,
  entityId: w.victoria.id,
  startOn,
})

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

/** The reversal's moment to the second (backdate only sets noon UTC). */
async function reversedAt(tx: DbOrTx, receiptId: string, iso: string) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update receipt_reversals set created_at = ${iso}::timestamptz
    where receipt_id = ${receiptId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

async function receiptIds(w: PostingWorld, subscriptionId: string) {
  const rows = await w.tx
    .select({ id: receipts.id })
    .from(receipts)
    .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.subscriptionId, subscriptionId)))
  return rows.map((r) => r.id)
}

/** A sale of `unit` with its deposit paid, the receipt moved to `day`. Returns both ids. */
async function paidOn(w: PostingWorld, unit: string, day: string, o?: { fx?: string }) {
  const sale = await w.paidSale(unit, o)
  const [receipt] = await receiptIds(w, sale)
  await backdate(w.tx, 'receipts', { column: 'id', id: receipt ?? '' }, day)
  return { sale, receipt: receipt ?? '' }
}

async function linkCount(tx: DbOrTx, org: string, entity: string, source: string, event: string) {
  const rows = await tx
    .select({ id: postingLinks.id })
    .from(postingLinks)
    .where(
      and(
        eq(postingLinks.organizationId, org),
        eq(postingLinks.entityId, entity),
        eq(postingLinks.sourceType, source as 'receipt'),
        eq(postingLinks.event, event as 'recorded'),
        eq(postingLinks.outcome, 'covered'),
      ),
    )
  return rows.length
}

// Each case builds several sales with receipts and reversals, too slow for 5 s on a busy CI runner.
describe('reversals around the start’s Lagos day', { timeout: 30_000 }, () => {
  it('leave out a reversal on the start day (to the last second) and before it, and count one a second later', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const cases = [
        ['A-01', `${S}T22:59:59Z`, 'excluded'], // 23:59:59 on S in Lagos
        ['A-02', `${S}T23:00:00Z`, 'counted'], // 00:00:00 on S+1 in Lagos
        ['A-03', `${addDays(S, -1)}T12:00:00Z`, 'excluded'],
        ['C-01', `${addDays(S, 3)}T12:00:00Z`, 'counted'],
        ['C-02', null, 'counted'],
      ] as const
      for (const [unit, at] of cases) {
        const { receipt } = await paidOn(w, unit, addDays(S, -5))
        if (at) {
          await reverse(w, receipt)
          await reversedAt(tx, receipt, at)
        }
      }
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      expect(worked.lines.map(lineText)).toEqual(Array(3).fill('Cr 2200 25500000.00'))
      expect(worked.counts.buyer_money_held).toBe(3)
      const { written } = await cover(tx, c)
      // Two reversals are inside the opening balances; the other two post later.
      expect(written['receipt · reversed']).toBe(2)
      expect(written['receipt · recorded']).toBe(5)
      expect(await linkCount(tx, w.org.id, w.victoria.id, 'receipt', 'reversed')).toBe(2)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))

  it('count the receipt in full when it is reversed the day after the start, and not at all when the start moves to that day', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const { receipt } = await paidOn(w, 'A-02', addDays(S, -3))
      await reverse(w, receipt)
      await reversedAt(tx, receipt, `${addDays(S, 1)}T09:00:00Z`)
      expect((await workedOutNow(tx, victoria(w))).lines.map(lineText)).toEqual([
        'Cr 2200 25500000.00',
      ])
      expect((await workedOutNow(tx, victoria(w, addDays(S, 1)))).lines).toEqual([])
    }))
})

describe('receipts and endings on S-1, S and S+1', () => {
  it('count receipts on or before the start only, summed into one line per sale', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sale = await w.offer('A-02', w.adaeze.id)
      const days = [addDays(S, -1), S, addDays(S, 1)]
      const amounts = ['3000000.00', '1000000.00', '2000000.00']
      for (const [i, amount] of amounts.entries()) {
        const r = await w.record(w.tunde.user, sale, amount, { reference: `TRF-${i}` })
        await backdate(tx, 'receipts', { column: 'id', id: r.receipt.id }, days[i] ?? S)
      }
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      expect(worked.lines.map(lineText)).toEqual(['Cr 2200 4000000.00'])
      await cover(tx, c)
      expect(await linkCount(tx, w.org.id, w.victoria.id, 'receipt', 'recorded')).toBe(2)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))

  it('swap a sale’s held money for its refund when it ended on the start, and keep it held when it ended the day after', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.setTerms({ percent: '10.00', clause: null }, { percent: '10.00', clause: null })
      const onS = await paidOn(w, 'A-02', addDays(S, -10))
      const after = await paidOn(w, 'A-03', addDays(S, -10))
      for (const [x, day] of [
        [onS, S],
        [after, addDays(S, 1)],
      ] as const) {
        const { endingId } = await w.endWithRefund(x.sale, 'cancelled')
        await backdate(tx, 'subscription_endings', { column: 'id', id: endingId }, day)
      }
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      // ₦25,500,000 received, 10% kept: ₦22,950,000 due on the sale that ended on the start.
      expect(worked.lines.map(lineText)).toEqual(['Cr 2200 25500000.00', 'Cr 2220 22950000.00'])
      expect(worked.lines[0]?.dims.subscriptionId).toBe(after.sale)
      expect(worked.lines[1]?.dims.subscriptionId).toBe(onS.sale)
      await cover(tx, c)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))
})

describe('refunds payable', () => {
  it('nets payments on or before the start, leaves out a later one, and drops a refund paid in full or kept in full', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.setTerms({ percent: '10.00', clause: null }, { percent: '10.00', clause: null })
      const ended = async (unit: string, override?: { amount: string; reason: string }) => {
        const { sale } = await paidOn(w, unit, addDays(S, -12))
        const made = await w.endWithRefund(sale, 'cancelled', override ?? null)
        await backdate(
          tx,
          'subscription_endings',
          { column: 'id', id: made.endingId },
          addDays(S, -6),
        )
        return made.refundId
      }
      const paySet = async (refundId: string, amount: string, day: string) => {
        const out = await w.pay(w.tunde.user, refundId, amount)
        await backdate(tx, 'refund_payments', { column: 'id', id: out.payment.id }, day)
      }
      const part = await ended('A-02')
      await paySet(part, '5000000.00', addDays(S, -5))
      await paySet(part, '3000000.00', S)
      await paySet(part, '4000000.00', addDays(S, 1))
      const full = await ended('A-03')
      await paySet(full, '22950000.00', addDays(S, -2))
      await ended('C-01', { amount: '25500000.00', reason: 'Forfeited' })
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      // 22,950,000 due less 5,000,000 and 3,000,000; the 4,000,000 on S+1 is paid later.
      expect(worked.lines.map(lineText)).toEqual(['Cr 2220 14950000.00'])
      expect(worked.counts.refunds_payable).toBe(1)
      const { written } = await cover(tx, c)
      expect(written['refund_payment · paid']).toBe(3)
      expect(written['refund · due']).toBe(3)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))

  it('keeps a foreign refund in its currency, at the sale’s rate, less each payment at the same rate', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.setTerms({ percent: '10.00', clause: null }, { percent: '10.00', clause: null })
      const { sale } = await paidOn(w, 'A-03', addDays(S, -12), { fx: '1960.000000' })
      const { refundId, endingId } = await w.endWithRefund(sale, 'cancelled')
      await backdate(tx, 'subscription_endings', { column: 'id', id: endingId }, addDays(S, -6))
      const fx = (rate: string) => ({ rate, source: 'cbn_official' as const, date: TODAY })
      const pays: [string, string, string][] = [
        ['3333.33', '1950.500000', addDays(S, -4)],
        ['3333.33', '1975.250000', S],
        ['1000.00', '1960.000000', addDays(S, 1)],
      ]
      for (const [amount, rate, day] of pays) {
        const out = await w.pay(w.tunde.user, refundId, amount, { account: w.vgGbp, fx: fx(rate) })
        await backdate(tx, 'refund_payments', { column: 'id', id: out.payment.id }, day)
      }
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      // £10,000 received, 10% kept: £9,000 due, less £6,666.66 paid by the start = £2,333.34 at ₦1,960.
      expect(worked.lines.map(lineText)).toEqual(['Cr 2220 4573346.40 GBP 2333.34 @1960.000000'])
      await cover(tx, c)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))
})

describe('rounding on foreign receipts', () => {
  it('rounds half up to the kobo once per receipt, at the receipt’s own rate', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sale = await w.offer('A-02', w.chidi.id, { fx: { rate: '1960.500000' } })
      // £1,000.01 × ₦1,960.50 = ₦1,960,519.605: half a kobo, up.
      const r = await w.record(w.tunde.user, sale, '1000.01', w.gbp('1960.500000'))
      await backdate(tx, 'receipts', { column: 'id', id: r.receipt.id }, addDays(S, -2))
      const c = victoria(w)
      const worked = await workedOutNow(tx, c)
      expect(worked.lines.map(lineText)).toEqual(['Cr 2200 1960519.61 GBP 1000.01 @1960.500000'])
      await cover(tx, c)
      expect(sums(worked.lines)).toEqual(sums(await builderLines(tx, c)))
    }))
})

describe('legal fees held on 2210', () => {
  it('splits what a part-payment pays towards the fee from the rest, and counts nothing the day before', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sale = await w.parkviewSaleWithFee()
      // The deposit (₦25,500,000) and the fee (₦4,250,000) are due together, deposit first.
      await w.record(w.tunde.user, sale, '2000000.00', { account: w.access })
      await w.record(w.tunde.user, sale, '25000000.00', { account: w.access, reference: 'TRF-2' })
      const c = { organizationId: w.org.id, entityId: w.parkview.id, startOn: TODAY }
      const worked = await workedOutLines(tx, { ...c, countedGrnIds: [] })
      // ₦27,000,000 received: the deposit in full and ₦1,500,000 of the fee.
      expect(worked.lines.map(lineText)).toEqual(['Cr 2200 25500000.00', 'Cr 2210 1500000.00'])
      expect(worked.counts).toMatchObject({ buyer_money_held: 1, buyer_charges_held: 1 })
      const before = await workedOutLines(tx, {
        ...c,
        startOn: addDays(TODAY, -1),
        countedGrnIds: [],
      })
      expect(before.lines).toEqual([])
    }))
})

describe('deliveries reversed after the start', () => {
  async function order(w: ProcurementWorld, project: ProcurementWorld['vg']) {
    return createPurchaseOrder(w.tx, w.org, project, w.bua, {
      status: 'approved',
      lines: [
        { phase: 'substructure', quantity: '2000', rate: '9800' },
        { phase: 'superstructure', description: 'Blocks 9 inch', quantity: '500', rate: '1200' },
      ],
    })
  }
  async function reverseAtMoment(
    w: ProcurementWorld,
    po: { approvedAt: Date | null },
    id: string,
    iso: string,
  ) {
    const ctx = await w.ctxOf(w.olumide.user)
    await reverseGoods(ctx, { id, reason: 'Wrong PO' }, afterApproval(po))
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx.execute(
      sql`update goods_receipts set reversed_at = ${iso}::timestamptz where id = ${id}`,
    )
    await w.tx.execute(sql`set local session_replication_role = origin`)
  }

  it('count one reversed after the start, leave out one reversed on it, and keep each company’s own', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const poV = await order(w, w.vg)
      const poP = await order(w, w.pv)
      const day = lagosTodayIso(afterApproval(poV))
      const line = (po: typeof poV, i: number, accepted: string) => ({
        poLineId: po.lines[i]?.id ?? '',
        accepted,
      })
      const onStart = await receive(w, poV, { lines: [line(poV, 0, '100')] })
      const later = await receive(w, poV, { lines: [line(poV, 0, '50')] })
      await receive(w, poV, { lines: [line(poV, 1, '500')] })
      await receive(w, poV, { lines: [line(poV, 0, '70')], now: afterApproval(poV, 2) })
      await receive(w, poP, { lines: [line(poP, 0, '200')] })
      await reverseAtMoment(w, poV, onStart.receipt.id, `${day}T22:59:59Z`)
      await reverseAtMoment(w, poV, later.receipt.id, `${day}T23:00:00Z`)
      const v = { organizationId: w.org.id, entityId: w.victoria.id, startOn: day }
      const p = { organizationId: w.org.id, entityId: w.parkview.id, startOn: day }
      const victoriaLines = await workedOutNow(tx, v)
      const parkviewLines = await workedOutNow(tx, p)
      // Victoria: 50 bags × ₦9,800 (reversed a second after the day ended) + 500 blocks × ₦1,200.
      expect(victoriaLines.lines.map(lineText)).toEqual(['Cr 2120 1090000.00'])
      expect(victoriaLines.lines[0]?.dims).toEqual({ projectId: w.vg.id, contactId: w.bua.id })
      expect(parkviewLines.lines.map(lineText)).toEqual(['Cr 2120 1960000.00'])
      expect(parkviewLines.lines[0]?.dims).toEqual({ projectId: w.pv.id, contactId: w.bua.id })
      await cover(tx, v)
      await cover(tx, p)
      // Received: the one reversed on the start (covered), the later reversal's and the block
      // delivery; the delivery recorded after the start is never covered. Reversed: only the first.
      expect(await grnLinks(tx, w, w.victoria.id, 'received')).toBe(3)
      expect(await grnLinks(tx, w, w.victoria.id, 'reversed')).toBe(1)
      expect(await grnLinks(tx, w, w.parkview.id, 'received')).toBe(1)
      expect(sums(victoriaLines.lines)).toEqual(sums(await builderLines(tx, v)))
      expect(sums(parkviewLines.lines)).toEqual(sums(await builderLines(tx, p)))
    }))
})

async function grnLinks(tx: DbOrTx, w: ProcurementWorld, entityId: string, event: string) {
  return linkCount(tx, w.org.id, entityId, 'grn', event)
}

describe('another company’s and another organization’s data', () => {
  it('never counts them, in the lines or in what the approval covers', () =>
    withRollback(async (tx) => {
      const mine = await postingWorld(tx, { started: false })
      const theirs = await postingWorld(tx, { started: false })
      await paidOn(mine, 'A-02', addDays(S, -4))
      await paidOn(theirs, 'A-02', addDays(S, -4))
      await paidOn(theirs, 'A-03', addDays(S, -4))
      const c = victoria(mine)
      expect((await workedOutNow(tx, c)).lines.map(lineText)).toEqual(['Cr 2200 25500000.00'])
      // Their company id under my organization, and mine under theirs, find nothing.
      const crossed = [
        { ...c, entityId: theirs.victoria.id },
        { ...victoria(theirs), entityId: mine.victoria.id },
      ]
      for (const x of crossed) expect((await workedOutNow(tx, x)).lines).toEqual([])
      const { written } = await cover(tx, c)
      expect(written['receipt · recorded']).toBe(1)
      const theirLinks = await tx
        .select({ id: postingLinks.id })
        .from(postingLinks)
        .where(eq(postingLinks.organizationId, theirs.org.id))
      expect(theirLinks).toEqual([])
      // Parkview, in my organization, has no money of its own at this start.
      const parkview = { ...c, entityId: mine.parkview.id }
      expect((await workedOutNow(tx, parkview)).lines).toEqual([])
    }))
})

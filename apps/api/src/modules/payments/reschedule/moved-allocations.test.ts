import { addDays, daysBetween } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, receipts } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { scheduleOf } from '../money-read'
import { repeatOf } from '../receipt-repeat'
import { INSTALMENT, type RescheduleWorld, rescheduleWorld } from './reschedule.test-world'

// Moved allocations (Sales slice 8 plan §8, decision 0054): after a reschedule splits a part-paid
// row, every per-receipt read sees each naira once (Applied to, credit, the reversal's Paid line,
// the repeat-receipt check), per-row reads see the part row (Finance home), and reversing a
// receipt whose allocation moved re-opens the part row with the schedule still adding up.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 31)

/** ₦3,000,000.00 pays instalment 1 and ₦520,833.00 of instalment 2; ₦479,167.00 the rest. */
const spanning = (w: RescheduleWorld) => w.partPaid('A-02', ['3000000.00', '479167.00'])

async function appliedTo(w: RescheduleWorld, receiptId: string) {
  const r = await w.client(w.aisha.user).client.finance.receipts.get({ id: receiptId })
  return { lines: r.appliedTo.map((a) => [a.label, a.amount]), credit: r.credit }
}

/** Moves the sale's rows so instalment 2 falls due `offset` days from today. */
async function instalment2On(w: RescheduleWorld, sub: string, offset: number) {
  const row = (await w.rows(sub)).find((r) => r.label === 'Instalment 2')
  await w.shift(sub, daysBetween(row?.dueOn ?? TODAY, addDays(TODAY, offset)))
}

/**
 * Puts every row of the sale on the 1st of its own month, with instalment 2 in this month, so it
 * is the only row due this month on any day. Shifting the schedule by a number of days can't: at a
 * month end instalment 1 or 3 lands in the same month.
 */
async function instalment2ThisMonth(tx: DbOrTx, w: RescheduleWorld, sub: string) {
  const row = (await w.rows(sub)).find((r) => r.label === 'Instalment 2')
  const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7))
  const months = monthOf(TODAY) - monthOf(row?.dueOn ?? TODAY)
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update schedule_rows
    set due_on = (date_trunc('month', due_on) + make_interval(months => ${months}::int))::date
    where organization_id = ${w.org.id} and subscription_id = ${sub}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** The labels of the sale's live rows due this month. */
async function dueThisMonth(w: RescheduleWorld, sub: string) {
  const rows = await w.rows(sub)
  return rows
    .filter((r) => !r.voidedAt && r.dueOn.startsWith(TODAY.slice(0, 7)))
    .map((r) => r.label)
}

describe('per-receipt reads after a split', T, () => {
  it('reads every receipt’s Applied to and credit as before', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await spanning(w)
      const before = await Promise.all(receiptIds.map((id) => appliedTo(w, id)))
      expect(before[0]).toEqual({
        lines: [
          ['Instalment 1', INSTALMENT],
          ['Instalment 2', '520833.00'],
        ],
        credit: '0.00',
      })
      const { applied } = await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      expect(applied.moved).toBe(2)
      expect(await Promise.all(receiptIds.map((id) => appliedTo(w, id)))).toEqual(before)
    }))

  it('lists the part row once on the reversal request’s Paid line', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await spanning(w)
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      const out = await w.client(w.org.owner).client.finance.receipts.reverse({
        id: receiptIds[0] ?? '',
        reason: 'recalled_by_bank',
        note: 'Recalled by the bank',
      })
      if (out.status !== 'pending') throw new Error('expected a request')
      const [r] = await tx
        .select({ summary: approvalRequests.summary })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, out.requestId))
      if (!r) throw new Error('no request')
      const { changes } = r.summary as { changes: { field: string; before: string | null }[] }
      expect(changes.find((c) => c.field === 'Paid')?.before).toBe('Instalment 1, Instalment 2')
    }))

  it('gives a repeated Record receipt the same allocated figure', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const requestKey = '01900000-0000-7000-8000-00000000abcd'
      const input = await w.input(sub, '1000000.00', { requestKey, email: false })
      await w.client(w.tunde.user).client.finance.receipts.record(input)
      await w.checkNow()
      const facts = {
        subscriptionId: sub,
        requestKey,
        amount: '1000000.00',
        currency: 'NGN',
        collectionAccountId: w.wema,
        receivedOn: TODAY,
      }
      const before = await repeatOf(tx, w.org.id, facts)
      expect(before?.credit).toBe('0.00')
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      expect(await repeatOf(tx, w.org.id, facts)).toEqual(before)
    }))
})

describe('per-row reads after a split', T, () => {
  it('Finance home’s share of what fell due drops the replaced row and keeps the part row', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT, '1000000.00'])
      await instalment2ThisMonth(tx, w, sub)
      expect(await dueThisMonth(w, sub)).toEqual(['Instalment 2'])
      const home = () => w.client(w.aisha.user).client.finance.home({})
      // Instalment 2 (₦2,479,167.00) fell due this month, ₦1,000,000.00 of it paid.
      expect((await home()).collected).toMatchObject({
        dueThisMonthNgn: INSTALMENT,
        paidOfDuePercent: 40,
      })
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      expect(await dueThisMonth(w, sub)).toEqual(['Instalment 2'])
      expect((await home()).collected).toMatchObject({
        dueThisMonthNgn: '1000000.00',
        paidOfDuePercent: 100,
      })
    }))
})

describe('reversing a receipt whose allocation moved', T, () => {
  it('re-opens the part row, overdue from its own date, and the schedule still adds up', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await w.partPaid('A-02', [INSTALMENT, '1000000.00'])
      await instalment2On(w, sub, -10)
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      const before = await w.moneyOf(sub)
      expect(before.overdue).toBeNull()
      await w.reverse(receiptIds[1] ?? '')
      const after = await w.moneyOf(sub)
      expect(after).toMatchObject({
        contractTotal: before.contractTotal,
        balance: w.total([before.balance, '1000000.00']),
        credit: '0.00',
        overdue: { amount: '1000000.00', oldestDueOn: addDays(TODAY, -10) },
      })
      const s = await w.saleOf(sub)
      const lines = await scheduleOf(tx, w.org.id, s.id, TODAY)
      const part = lines.find((l) => l.part)
      expect(part).toMatchObject({ label: 'Instalment 2', paid: '0.00', status: 'overdue' })
      // The receipt reads reversed; its allocations stay as written.
      const [r] = await tx
        .select()
        .from(receipts)
        .where(eq(receipts.id, receiptIds[1] ?? ''))
      expect(r?.status).toBe('reversed')
    }))

  it('a second reschedule moves only the allocations that still count', () =>
    withRollback(async (tx) => {
      const w = await rescheduleWorld(tx)
      const { sub, receiptIds } = await spanning(w)
      await w.reschedule(sub, { months: 12, nextDueOn: NEXT })
      await w.reverse(receiptIds[1] ?? '')
      const before = await w.moneyOf(sub)
      const second = await w.reschedule(sub, { months: 6, nextDueOn: NEXT })
      expect(second.facts.revisions.count).toBe(1)
      expect(second.facts.moves.map((m) => [m.receiptId, m.amount])).toEqual([
        [receiptIds[0], '520833.00'],
      ])
      const parts = (await w.rows(sub)).filter((r) => r.splitFromRowId)
      expect(parts.map((p) => [p.amount, p.voidReason])).toEqual([
        ['1000000.00', 'rescheduled'],
        ['520833.00', null],
      ])
      expect(await w.moneyOf(sub)).toMatchObject({
        contractTotal: before.contractTotal,
        balance: before.balance,
        received: before.received,
        credit: '0.00',
      })
      expect(await appliedTo(w, receiptIds[0] ?? '')).toEqual({
        lines: [
          ['Instalment 1', INSTALMENT],
          ['Instalment 2', '520833.00'],
        ],
        credit: '0.00',
      })
    }))
})

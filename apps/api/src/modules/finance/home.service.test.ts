import { Decimal, percentPaid, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { refundsWorld } from '@/modules/payments/refunds/refunds.test-world'
import { shift } from '@/modules/payments/reminders/reminders.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { lagosMonth } from './home.service'

// Finance home (Sales slice 7 plan §5): Overdue as Sales' header reads it, Collected this month in
// naira at each receipt's rate, what fell due this month at each sale's own rate, and the Refund
// due queue (oldest first, Finance create only), all over the member's scope.

describe('lagosMonth', () => {
  it('is the month today falls in, to the next month’s first day', () => {
    expect(lagosMonth('2026-12-15')).toEqual({ from: '2026-12-01', to: '2027-01-01' })
    expect(lagosMonth('2027-02-28')).toEqual({ from: '2027-02-01', to: '2027-03-01' })
  })
})

describe('Finance home', () => {
  it('reads overdue as Sales does, within scope and the filters', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const sub = await w.paidSale('A-02')
      // The first instalment fell due 10 days ago.
      await shift(tx, sub, -41)
      const home = await w.client(w.aisha.user).client.finance.home({})
      const sales = await w.client(w.grace.user).client.sales.overdue.list({})
      expect(home.overdue).toEqual(sales.totals)
      expect(home.overdue).toMatchObject({ sales: 1, buyers: 1 })
      const elsewhere = await w
        .client(w.aisha.user)
        .client.finance.home({ entityId: w.parkview.id })
      expect(elsewhere.overdue).toMatchObject({ sales: 0, amountNgnApprox: '0.00' })
      expect((await w.client(w.funmi.user).client.finance.home({})).overdue.sales).toBe(0)
    }))

  it('collects this month in naira at each rate, against what fell due at each sale’s rate', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const ngn = await w.paidSale('A-02')
      const gbp = await w.paidSale('A-03', { fx: '2100' })
      // A deposit falls due when the offer runs out, a week on, which from the 25th is next
      // month. Move each schedule so its deposit falls due today, whatever the day of the month.
      for (const sub of [ngn, gbp]) await depositDueToday(tx, sub)
      const money = await subscriptionMoney(
        tx,
        w.org.id,
        [await w.saleOf(ngn), await w.saleOf(gbp)],
        TODAY,
      )
      const gbpDeposit = money.get(gbp)?.depositAmount ?? '0'
      // Both deposits fall due today; each sale's first instalment is next month.
      const due = new Decimal(DEPOSIT).plus(new Decimal(gbpDeposit).times(2100).toDecimalPlaces(2))
      const paid = new Decimal(DEPOSIT).plus('21000000.00')
      const home = await w.client(w.aisha.user).client.finance.home({})
      expect(home.collected).toEqual({
        amountNgn: '46500000.00',
        count: 2,
        dueThisMonthNgn: toMoneyString(due),
        paidOfDuePercent: percentPaid(toMoneyString(paid), toMoneyString(due)),
      })
      expect(
        (await w.client(w.aisha.user).client.finance.home({ projectId: w.pv.id })).collected,
      ).toEqual({
        amountNgn: '0.00',
        count: 0,
        dueThisMonthNgn: '0.00',
        paidOfDuePercent: null,
      })
    }))

  it('queues refunds with something left, oldest first, for Finance create only', () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const ids: string[] = []
      for (const unit of ['A-01', 'A-02', 'A-03', 'C-01', 'C-02']) {
        const sub = await w.paidSale(unit, { amount: '1000000.00' })
        const { refundId } = await w.endWithRefund(sub, 'cancelled')
        ids.push(refundId)
      }
      const first = ids[0] ?? ''
      // The first is paid in full: it leaves the queue. The second is part paid.
      await w.pay(w.tunde.user, first, '1000000.00')
      await w.pay(w.tunde.user, ids[1] ?? '', '400000.00')
      const home = await w.client(w.tunde.user).client.finance.home({})
      expect(home.refundsDue.map((r) => r.refundId)).toEqual(ids.slice(1))
      expect(home.refundsDueMore).toBe(0)
      expect(home.refundsDue[0]).toMatchObject({
        subscriptionNumber: expect.stringMatching(/^SUB-\d{4}$/),
        buyerName: 'Adaeze Okonkwo',
        unitNumber: 'A-02',
        projectName: 'Victoria Gardens Phase 2',
        currency: 'NGN',
        due: '1000000.00',
        outstanding: '600000.00',
        recordedOn: TODAY,
      })
      // Finance view without create (Viewer) sees the tiles but no queue.
      const viewerHome = await w.client(w.viewer.user).client.finance.home({})
      expect(viewerHome.refundsDue).toEqual([])
      expect(viewerHome.refundsDueMore).toBe(0)
    }))
})

/** Shifts a sale's whole schedule so its deposit falls due today (Lagos). */
async function depositDueToday(tx: DbOrTx, subscriptionId: string): Promise<void> {
  const rows = await tx.execute<{ days: number }>(sql`
    select (${TODAY}::date - due_on)::int as days from schedule_rows
    where subscription_id = ${subscriptionId} and kind = 'deposit' order by version desc limit 1`)
  const days = rows.rows[0]?.days ?? 0
  if (days !== 0) await shift(tx, subscriptionId, days)
}

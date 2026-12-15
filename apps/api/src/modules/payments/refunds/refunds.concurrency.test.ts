import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { refundPayments } from '@/db/schema'
import { clientAs } from '@/test/router-client'
import { refundsWorld } from './refunds.test-world'

// Real commits on separate pool connections (Sales slice 7 plan §8 *Refunds*): Record refund
// payment locks the refund row before it reads what is left, so two payments landing together
// both go through only while together they fit the refund due, and never overpay it.

const RACES = { timeout: 60_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

/** A committed ₦25,500,000.00 refund due (no terms: everything received is owed back). */
async function committedRefund() {
  return db.transaction(async (tx) => {
    const w = await refundsWorld(tx)
    const sub = await w.paidSale('A-02')
    // Test-only: the ending's other steps (schedule, unit, letters) are PR 5's; skip their guards.
    await tx.execute(sql`set local session_replication_role = replica`)
    const { refundId } = await w.endWithRefund(sub, 'cancelled')
    return { w, refundId, sub }
  })
}

describe('refund payments under concurrent requests', RACES, () => {
  it('two payments that together pass the refund due: one lands, the other is over due', async () => {
    const { w, refundId } = await committedRefund()
    const as = () => clientAs(db, w.tunde.user, { activeOrganizationId: w.org.id }).client
    const results = await Promise.allSettled([
      as().finance.refunds.recordPayment(w.payInput(refundId, '15000000.00')),
      as().finance.refunds.recordPayment(w.payInput(refundId, '15000000.00')),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:over_due', 'ok'])
    const rows = await db.select().from(refundPayments).where(eq(refundPayments.refundId, refundId))
    expect(rows.map((r) => r.amount)).toEqual(['15000000.00'])
  })

  it('two payments that fit together both land', async () => {
    const { w, refundId, sub } = await committedRefund()
    const as = () => clientAs(db, w.tunde.user, { activeOrganizationId: w.org.id }).client
    const results = await Promise.allSettled([
      as().finance.refunds.recordPayment(w.payInput(refundId, '12750000.00')),
      as().finance.refunds.recordPayment(w.payInput(refundId, '12750000.00')),
    ])
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    const summary = await as().finance.refunds.get({ subscriptionId: sub })
    expect(summary).toMatchObject({ outstanding: '0.00', status: 'paid' })
  })
})

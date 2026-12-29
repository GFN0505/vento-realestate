import { payBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contextFor, createMember } from '@/test/factories'
import { approveAs, settleCommittedFiles } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput } from './bills.pay.test-world'
import { askReversal, HALF, type PaidWorld, paidWorld, WHY } from './bills-reversal.test-world'
import { payBill } from './pay'
import { reversePayment } from './reverse-payment'
import { voidBill } from './void'

// Reversing at the same moment on real connections (Finance slice 9 plan §9 "Races"): a
// reversal's approval against a new payment, against a void, against another reversal's approval,
// and the same reversal asked twice. Every write takes the organization lock first (0082's
// order), so each pair ends one way only and the bill's status agrees with its live payments.
// Each test commits its own organization.

const T = { timeout: 120_000 }

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

/**
 * Committed: BILL-0001 paid half (or two halves) by Tunde, Aisha a second Finance approver, and
 * a reversal of the first payment asked by Tunde (and of the second, with `askSecond`).
 */
async function committed(o: { both?: boolean; askSecond?: boolean } = {}) {
  return (await db.transaction(async (tx) => {
    const w = await paidWorld(tx, { settle: HALF })
    await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
    const second = o.both ? (await payAs(tx, w, await payInput(w, w.billId, HALF))).paymentId : null
    const first = await askReversal(w, w.paymentId)
    const other = second && o.askSecond !== false ? await askReversal(w, second) : null
    await settleCommittedFiles(tx, w.org.id)
    return { w, second, requestId: first.requestId, otherId: other?.requestId ?? null }
  })) as { w: PaidWorld; second: string | null; requestId: string; otherId: string | null }
}

const bill = async (id: string) =>
  (
    await db.execute<{ status: string; version: number; live: number }>(sql`
      select b.status::text, b.version,
        (select count(*)::int from bill_payments p where p.bill_id = b.id
          and not exists (select 1 from bill_payment_reversals r where r.payment_id = p.id)) as live
      from vendor_bills b where b.id = ${id}`)
  ).rows[0]

const ctx = (w: PaidWorld, who: 'tunde' | 'owner') =>
  contextFor(db, who === 'owner' ? w.org.owner : w.tunde.user, w.org, w.storage)

describe('reversing at once', () => {
  it('an approval and a payment of the rest: one wins, the other is stale', T, async () => {
    const { w, requestId } = await committed()
    const v = (await bill(w.billId))?.version ?? 0
    const pay = payBillInput.parse({
      billId: w.billId,
      version: v,
      requestKey: '0190a000-0000-7000-8000-00000000c001',
      settle: HALF,
      paidOn: PAID_ON,
      collectionAccountId: w.wema,
    })
    const results = await Promise.all([
      outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
      outcome(ctx(w, 'tunde').then((c) => payBill(c, pay, PAID_ON))),
    ])
    expect(results.filter((r) => r === 'ok')).toHaveLength(1)
    expect(results.find((r) => r !== 'ok')).toMatch(/^(approval_stale|stale)$/)
    const after = await bill(w.billId)
    expect(after).toEqual(
      results[0] === 'ok'
        ? { status: 'approved', version: v + 1, live: 0 }
        : { status: 'paid', version: v + 1, live: 2 },
    )
  })

  it(
    'an approval and a void asked at once never leave a void beside a live payment',
    T,
    async () => {
      const { w, requestId } = await committed()
      const v = (await bill(w.billId))?.version ?? 0
      const results = await Promise.all([
        outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
        outcome(
          ctx(w, 'tunde').then((c) => voidBill(c, { id: w.billId, version: v, reason: WHY })),
        ),
      ])
      expect(results[0]).toBe('ok')
      expect(results[1]).toMatch(/^(bill_paid|stale)$/)
      const voids = await db.execute<{ n: number }>(sql`select count(*)::int as n
      from approval_requests where subject_id = ${w.billId} and action_key = 'finance.bill.void'`)
      expect(voids.rows[0]?.n).toBe(0)
      expect(await bill(w.billId)).toMatchObject({ status: 'approved', live: 0 })
    },
  )

  it(
    'two reversals approved at once: one posts, the other expires as the bill moved',
    T,
    async () => {
      const { w, requestId, otherId } = await committed({ both: true })
      if (!otherId) throw new Error('no second request')
      const results = await Promise.all([
        outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
        outcome(ctx(w, 'owner').then((c) => approveAs(c, otherId))),
      ])
      expect(results.sort()).toEqual(['approval_stale', 'ok'])
      expect(await bill(w.billId)).toMatchObject({ status: 'part_paid', live: 1 })
    },
  )

  it('the same reversal asked twice at once makes one request', T, async () => {
    const { w, second } = await committed({ both: true, askSecond: false })
    if (!second) throw new Error('no second payment')
    const v = (await bill(w.billId))?.version ?? 0
    const ask = (who: 'tunde' | 'owner') =>
      outcome(
        ctx(w, who).then((c) =>
          reversePayment(c, { paymentId: second, billVersion: v, reason: WHY }),
        ),
      )
    const results = await Promise.all([ask('tunde'), ask('owner')])
    expect(results.sort()).toEqual(['ok', 'reversal_pending'])
    const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from approval_requests
      where subject_id = ${second} and status = 'pending'`)
    expect(n.rows[0]?.n).toBe(1)
  })
})

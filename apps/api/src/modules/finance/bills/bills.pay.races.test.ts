import { payBillInput, voidBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contextFor } from '@/test/factories'
import { rulesWorld, sentAndApproved, settleCommittedFiles } from './bills.approve.test-world'
import { BUA_TIN, PAID_ON, TOTAL } from './bills.pay.test-world'
import type { BillsWorld } from './bills.test-world'
import { payBill } from './pay'
import { voidBill } from './void'

// Paying at the same moment on real connections (Finance slice 9 plan §5 lock order): two people
// paying all that is left make one payment; the same key twice gives one payment back to both;
// a payment and a void asked together end one way only. Each test commits its own organization.

const T = { timeout: 120_000 }
const ROUNDS = 3

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

async function approvedBill() {
  return (await db.transaction(async (tx) => {
    const w = await rulesWorld(tx)
    await tx.execute(sql`update contacts set tin = ${BUA_TIN}
      where organization_id = ${w.org.id} and id = ${w.bua.id}`)
    const { id } = await sentAndApproved(w, tx)
    await settleCommittedFiles(tx, w.org.id)
    return { w, id }
  })) as { w: BillsWorld; id: string }
}

const version = async (id: string) =>
  (await db.execute<{ version: number }>(sql`select version from vendor_bills where id = ${id}`))
    .rows[0]?.version ?? 0

const input = (w: BillsWorld, id: string, v: number, key: string) =>
  payBillInput.parse({
    billId: id,
    version: v,
    requestKey: key,
    settle: TOTAL,
    paidOn: PAID_ON,
    collectionAccountId: w.wema,
  })

const count = async (orgId: string) =>
  (
    await db.execute<{ n: number; wht: string | null }>(sql`
      select count(*)::int as n, sum(wht_amount)::text as wht from bill_payments
      where organization_id = ${orgId}`)
  ).rows[0]

describe('paying at once', () => {
  it('two people paying all that is left make one payment', T, async () => {
    for (let i = 0; i < ROUNDS; i += 1) {
      const { w, id } = await approvedBill()
      const v = await version(id)
      const ctx = () => contextFor(db, w.tunde.user, w.org, w.storage)
      const owner = () => contextFor(db, w.org.owner, w.org, w.storage)
      const results = await Promise.all([
        outcome(
          ctx().then((c) =>
            payBill(c, input(w, id, v, `0190a000-0000-7000-8000-00000000a${i}01`), PAID_ON),
          ),
        ),
        outcome(
          owner().then((c) =>
            payBill(c, input(w, id, v, `0190a000-0000-7000-8000-00000000a${i}02`), PAID_ON),
          ),
        ),
      ])
      expect(results.filter((r) => r === 'ok')).toHaveLength(1)
      expect(results.find((r) => r !== 'ok')).toMatch(/^(stale|over_outstanding|bill_not_payable)$/)
      expect(await count(w.org.id)).toEqual({ n: 1, wht: '392000.00' })
    }
  })

  it('the same key sent twice gives both the one payment', T, async () => {
    const { w, id } = await approvedBill()
    const v = await version(id)
    const key = '0190a000-0000-7000-8000-00000000b001'
    const pay = () =>
      contextFor(db, w.tunde.user, w.org, w.storage).then((c) =>
        payBill(c, input(w, id, v, key), PAID_ON),
      )
    const [a, b] = await Promise.all([pay(), pay()])
    expect(a.paymentId).toBe(b.paymentId)
    expect(await count(w.org.id)).toEqual({ n: 1, wht: '392000.00' })
  })

  it('a payment and a void asked together end one way', T, async () => {
    for (let i = 0; i < ROUNDS; i += 1) {
      const { w, id } = await approvedBill()
      const v = await version(id)
      const ctx = () => contextFor(db, w.tunde.user, w.org, w.storage)
      const [paid, voided] = await Promise.all([
        outcome(
          ctx().then((c) =>
            payBill(c, input(w, id, v, `0190a000-0000-7000-8000-00000000c${i}01`), PAID_ON),
          ),
        ),
        outcome(
          ctx().then((c) =>
            voidBill(c, voidBillInput.parse({ id, version: v, reason: 'Recorded twice.' })),
          ),
        ),
      ])
      const state = (
        await db.execute<{ status: string; waiting: number }>(sql`
          select b.status::text as status,
            (select count(*)::int from approval_requests q where q.subject_id = b.id
              and q.action_key = 'finance.bill.void' and q.status = 'pending') as waiting
          from vendor_bills b where b.id = ${id}`)
      ).rows[0]
      if (paid === 'ok') {
        expect(state).toEqual({ status: 'paid', waiting: 0 })
        expect(voided).not.toBe('ok')
      } else {
        expect(paid).toMatch(/^(void_pending|stale)$/)
        expect(voided).toBe('ok')
        expect(state).toEqual({ status: 'approved', waiting: 1 })
        expect((await count(w.org.id))?.n).toBe(0)
      }
    }
  })

  it('two bills to one vendor near a small company’s limit: only one is exempt', T, async () => {
    const { w, first, second } = await db.transaction(async (tx) => {
      const w = await rulesWorld(tx)
      await tx.execute(sql`update contacts set tin = ${BUA_TIN}
        where organization_id = ${w.org.id} and id = ${w.bua.id}`)
      await tx.execute(sql`update books_settings set wht_small_company = true
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      const po = await sentAndApproved(w, tx)
      const other = await sentAndApproved(
        w,
        tx,
        w.poBill({
          purchaseOrderId: null,
          invoiceNumber: 'BUA-2',
          invoiceTotal: '1500000.00',
          lines: [
            {
              kind: 'account',
              accountId: await w.accountId('6100'),
              description: 'Blocks',
              amount: '1500000.00',
              vat: 'none',
              noVatReason: 'Exempt supply',
              whtCategory: 'supply_goods',
            },
          ],
        }),
      )
      await settleCommittedFiles(tx, w.org.id)
      return { w: w as BillsWorld, first: po.id, second: other.id }
    })
    // Each alone is a base of ₦1,500,000.00, inside ₦2,000,000.00; together they pass it.
    // Note: the organization lock (FOR NO KEY UPDATE, the first lock `pay` takes) already
    // serialises these two, so this proves the outcome, not the company-vendor advisory lock on its
    // own; that lock is what keeps it right if the organization lock is ever narrowed.
    const pay = async (id: string, settle: string, key: string) => {
      const sheet = { ...input(w, id, await version(id), key), settle }
      return payBill(await contextFor(db, w.tunde.user, w.org, w.storage), sheet, PAID_ON)
    }
    await Promise.all([
      pay(first, '1612500.00', '0190a000-0000-7000-8000-00000000d001'),
      pay(second, '1500000.00', '0190a000-0000-7000-8000-00000000d002'),
    ])
    expect(await count(w.org.id)).toEqual({ n: 2, wht: '30000.00' })
  })
})

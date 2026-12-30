import { lockInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { finishCatchUp } from '@/modules/ledger/close/close.test-world'
import { lockCompany } from '@/modules/ledger/close/lock'
import { contextFor, createMember } from '@/test/factories'
import { approveAs, settleCommittedFiles } from '../bills/bills.approve.test-world'
import { payInput } from '../bills/bills.pay.test-world'
import { askReversal } from '../bills/bills-reversal.test-world'
import { payBill } from '../bills/pay'
import { reversePayment } from '../bills/reverse-payment'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'
import {
  accountBill,
  nrsKey,
  REMIT_ON,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Remitting at the same moment on real connections (Finance slice 10 plan §9 "Races"): two
// remittances of one period, the same key twice, a remittance against a reversal's approval, and
// a remittance against a reversal being asked. Each test commits its own organization; whatever
// the order, no payment is covered twice and none is both reversed and remitted.

const T = { timeout: 120_000 }

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

/**
 * Committed: December's NRS WHT left, with (optionally) a reversal of Lagos Roofing's asked, or
 * another approved Lagos Roofing bill (₦1,000,000.00) and its payment's input for 22 Dec.
 */
async function committed(o: { ask?: boolean; open?: boolean } = {}) {
  return (await db.transaction(async (tx) => {
    const w = await taxesWorld(tx)
    // The books' catch-up done, so a month can be locked.
    await finishCatchUp(tx, w.org.id, w.victoria.id)
    await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
    const asked = o.ask ? await askReversal({ ...w, billId: w.roofBill }, w.roofPayment) : null
    const billId = o.open
      ? await accountBill(tx, w, {
          number: 'LRC-RACE',
          total: '1000000.00',
          vendorId: w.roofing.id,
        })
      : null
    const pay = billId ? await payInput(w, billId, '1000000.00', { paidOn: '2026-12-22' }) : null
    await settleCommittedFiles(tx, w.org.id)
    return { w, requestId: asked?.requestId ?? null, pay }
  })) as {
    w: TaxesWorld
    requestId: string | null
    pay: Awaited<ReturnType<typeof payInput>> | null
  }
}

const ctx = (w: TaxesWorld, who: 'tunde' | 'owner') =>
  contextFor(db, who === 'owner' ? w.org.owner : w.tunde.user, w.org, w.storage)

/** What the database holds: items per payment, and payments both reversed and remitted. */
async function facts(orgId: string) {
  const r = await db.execute<{ remittances: number; twice: number; both: number }>(sql`
    select
      (select count(*)::int from wht_remittances where organization_id = ${orgId}) as remittances,
      (select count(*)::int from (select payment_id from wht_remittance_items
        where organization_id = ${orgId} group by payment_id having count(*) > 1) t) as twice,
      (select count(*)::int from wht_remittance_items i join bill_payment_reversals v
        on v.organization_id = i.organization_id and v.payment_id = i.payment_id
        where i.organization_id = ${orgId}) as both`)
  return r.rows[0]
}

describe('remitting at once', () => {
  it('two remittances of one period: one records, the other finds nothing left', T, async () => {
    const { w } = await committed()
    const results = await Promise.all([
      outcome(ctx(w, 'tunde').then((c) => recordRemittance(c, remitIn(w), REMIT_ON))),
      outcome(ctx(w, 'owner').then((c) => recordRemittance(c, remitIn(w), REMIT_ON))),
    ])
    expect(results.sort()).toEqual(['nothing_to_remit', 'ok'])
    expect(await facts(w.org.id)).toEqual({ remittances: 1, twice: 0, both: 0 })
  })

  it('the same key sent twice at once records once and answers both the same', T, async () => {
    const { w } = await committed()
    const input = remitIn(w)
    const [a, b] = await Promise.all([
      ctx(w, 'tunde').then((c) => recordRemittance(c, input, REMIT_ON)),
      ctx(w, 'tunde').then((c) => recordRemittance(c, input, REMIT_ON)),
    ])
    expect(a).toEqual(b)
    expect(await facts(w.org.id)).toEqual({ remittances: 1, twice: 0, both: 0 })
  })

  it('a remittance and a reversal’s approval: never both on one payment', T, async () => {
    const { w, requestId } = await committed({ ask: true })
    if (!requestId) throw new Error('no reversal asked')
    const results = await Promise.all([
      outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
      outcome(ctx(w, 'tunde').then((c) => recordRemittance(c, remitIn(w), REMIT_ON))),
    ])
    expect(results[0]).toBe('ok')
    // First, the reversal waits (refused); after, Lagos Roofing's payment is gone (stale).
    expect(results[1]).toMatch(/^(reversal_waiting|stale)$/)
    expect(await facts(w.org.id)).toEqual({ remittances: 0, twice: 0, both: 0 })
  })

  it('a remittance and a reversal being asked: one of them is refused', T, async () => {
    const { w } = await committed()
    const v = (
      await db.execute<{ version: number }>(sql`select version from vendor_bills
        where organization_id = ${w.org.id} and id = ${w.roofBill}`)
    ).rows[0]?.version
    const results = await Promise.all([
      outcome(ctx(w, 'tunde').then((c) => recordRemittance(c, remitIn(w), REMIT_ON))),
      outcome(
        ctx(w, 'tunde').then((c) =>
          reversePayment(c, {
            paymentId: w.roofPayment,
            billVersion: v ?? 0,
            reason: 'Paid against the wrong bill.',
          }),
        ),
      ),
    ])
    // Remitted first: the ask is refused as remitted. Asked first: the remittance waits on it.
    expect([
      ['ok', 'wht_remitted'],
      ['reversal_waiting', 'ok'],
    ]).toContainEqual(results)
    expect(await facts(w.org.id)).toMatchObject({ twice: 0, both: 0 })
  })

  it('a remittance while its day’s month is being locked: one order only', T, async () => {
    const { w } = await committed()
    const owner = await ctx(w, 'owner')
    const JAN_END = '2027-01-31'
    const AFTER = '2027-02-05'
    const list = await closeChecklistOf(owner, { entityId: w.victoria.id, through: JAN_END })
    const open = list.items.filter((i) => i.state !== 'done')
    const lock = lockInput.parse({
      entityId: w.victoria.id,
      through: JAN_END,
      seenLockedThrough: null,
      seenOpen: list.open,
      seenItems: open.map((i) => ({ key: i.key, amount: i.amount ?? null })),
      reason: list.open > 0 ? 'Race test' : undefined,
    })
    const [remit, locked] = await Promise.all([
      outcome(ctx(w, 'tunde').then((c) => recordRemittance(c, remitIn(w), AFTER))),
      outcome(lockCompany(owner, lock, AFTER)),
    ])
    // Remitted first: the lock lands after it (or sees its checklist moved). Locked first: the
    // remittance's day is inside the lock and it is refused.
    expect([
      ['ok', 'ok'],
      ['ok', 'checklist_changed'],
      ['ok', 'lock_changed'],
      ['books_locked', 'ok'],
    ]).toContainEqual([remit, locked])
    const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from wht_remittances
      where organization_id = ${w.org.id}`)
    expect(r.rows[0]?.n).toBe(remit === 'ok' ? 1 : 0)
  })

  it(
    'a remittance and a payment at once: the payment always lands, in one lock order',
    T,
    async () => {
      const { w, pay } = await committed({ open: true })
      if (!pay) throw new Error('no open bill')
      const [paid, remit] = await Promise.all([
        outcome(ctx(w, 'tunde').then((c) => payBill(c, pay, REMIT_ON))),
        outcome(ctx(w, 'owner').then((c) => recordRemittance(c, remitIn(w), REMIT_ON))),
      ])
      expect(paid).toBe('ok')
      // Paid first, the sheet's ₦892,000.00 over two is stale; remitted first, the ₦20,000.00 waits.
      expect(['ok', 'stale']).toContain(remit)
      const start = await remitStart(
        await ctx(w, 'owner'),
        { ...nrsKey(w), paidOn: REMIT_ON },
        REMIT_ON,
      )
      expect(start).toMatchObject(
        remit === 'ok' ? { amount: '20000.00', count: 1 } : { amount: '912000.00', count: 3 },
      )
      expect(await facts(w.org.id)).toMatchObject({ twice: 0, both: 0 })
    },
  )
})

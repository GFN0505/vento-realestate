import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { paystackFailure, scriptedGateway } from '@/integrations/paystack/scripted'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { startCheckout } from './checkout'
import { checkDueCheckouts } from './checkout-sweep'
import { type PayWorld, payWorld, receiptsOf } from './pay.test-world'
import { linkFactsBySales } from './pay-links'
import { settleReference } from './settle'

// Finance slice 12 PR 2 (plan §5 "Sweep" step 3, §9 "Checkout sweep"): an open checkout is
// checked 2, 10 and 60 minutes after it started and at 24 hours, then expired; paid in between
// is receipted (and emailed) by the sweep; a payment Paystack confirms after expiry still
// settles; Paystack down leaves the next check due. It runs with finance.paystack off
// (decision 0091: the flag gates only starting a checkout).

const T = { timeout: 120_000 }

async function open(w: PayWorld, amount = '50000.00') {
  const token = await w.tokenOf()
  const [f] = (await linkFactsBySales(w.db, w.org.id, [w.adaezeSale])).values()
  if (!f?.linkId || !f.email) throw new Error('no link')
  const s = await startCheckout(
    w.checkoutDeps(),
    { ...f, linkId: f.linkId, email: f.email },
    token,
    amount,
  )
  if (s.kind !== 'redirect') throw new Error('not started')
  return decodeURIComponent(s.url.split('/').at(-1) ?? '')
}

/** Minutes from the checkout's start to its next check. */
async function nextCheckIn(w: PayWorld, reference: string) {
  const r = await w.db.execute<{ m: number | null }>(sql`
    select round(extract(epoch from next_check_at - created_at) / 60)::int as m
    from paystack_checkouts where organization_id = ${w.org.id} and reference = ${reference}`)
  return r.rows[0]?.m ?? null
}

const sweep = (w: PayWorld, transport = w.fake) => checkDueCheckouts(w.deps(transport))

describe('the checkout sweep', T, () => {
  it('checks at 2, 10 and 60 minutes and 24 hours, then expires an unpaid checkout', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = await open(w)
      expect(await nextCheckIn(w, ref)).toBe(2)
      await w.age(ref, 1)
      expect(await sweep(w)).toMatchObject({ checked: 0 })
      await w.age(ref, 1)
      expect(await sweep(w)).toMatchObject({ checked: 1, waiting: 1 })
      expect(await w.checkoutOf(ref)).toMatchObject({ status: 'open', attempts: 1 })
      expect(await nextCheckIn(w, ref)).toBe(10)
      // Not due again until 10 minutes.
      expect(await sweep(w)).toMatchObject({ checked: 0 })
      await w.age(ref, 8)
      expect(await sweep(w)).toMatchObject({ checked: 1, waiting: 1 })
      expect(await nextCheckIn(w, ref)).toBe(60)
      await w.age(ref, 50)
      expect(await sweep(w)).toMatchObject({ checked: 1, waiting: 1 })
      expect(await nextCheckIn(w, ref)).toBe(1440)
      await w.age(ref, 1380)
      expect(await sweep(w)).toMatchObject({ checked: 1, expired: 1 })
      expect(await w.checkoutOf(ref)).toMatchObject({
        status: 'expired',
        attempts: 4,
        next_check_at: null,
      })
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(0)
    }))

  it('paid between checks: the sweep receipts it and emails the receipt', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = await open(w, '75000.00')
      w.pay(ref)
      await w.age(ref, 2)
      expect(await sweep(w)).toMatchObject({ checked: 1, paid: 1 })
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toMatchObject([
        { amount: '75000.00', method: 'card' },
      ])
      expect((await w.checkoutOf(ref)).status).toBe('paid')
      expect(w.mailer.messages.length).toBeGreaterThan(0)
      // Never checked again.
      await w.age(ref, 60)
      expect(await sweep(w)).toMatchObject({ checked: 0 })
    }))

  it('a payment Paystack confirms after expiry still settles (the transaction decides)', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = await open(w)
      await w.age(ref, 24 * 60 + 1)
      expect(await sweep(w)).toMatchObject({ expired: 1 })
      w.pay(ref)
      // The webhook's settle, after the checkout expired.
      const s = await settleReference(w.checkoutDeps(), { ...w.lineage, reference: ref })
      expect(s.kind).toBe('receipted')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
      // Paid after all: the checkout says so once its transaction exists (0127).
      expect(await w.checkoutOf(ref)).toMatchObject({ status: 'paid', next_check_at: null })
    }))

  it('Paystack down: counted as failed, the next check already set', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = await open(w)
      await w.age(ref, 2)
      const down = scriptedGateway({ verifyTransaction: [paystackFailure('unavailable', 503)] })
      expect(await checkDueCheckouts(w.deps(down))).toMatchObject({ checked: 1, failed: 1 })
      expect(await w.checkoutOf(ref)).toMatchObject({ status: 'open', attempts: 1 })
      expect(await nextCheckIn(w, ref)).toBe(10)
    }))

  it('runs with finance.paystack off (decision 0091)', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = await open(w)
      w.pay(ref)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      await w.age(ref, 2)
      expect(await sweep(w)).toMatchObject({ checked: 1, paid: 1 })
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))

  it('a failed Initialize is never checked', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = await open(w)
      await tx.execute(sql`update paystack_checkouts set status = 'failed', next_check_at = null
        where organization_id = ${w.org.id} and reference = ${ref}`)
      await w.age(ref, 5)
      expect(await sweep(w)).toMatchObject({ checked: 0 })
    }))
})

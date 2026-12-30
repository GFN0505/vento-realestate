import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { env } from '@/env'
import { createFakeTransport } from '@/integrations/paystack/fake'
import { TODAY } from '@/modules/sales/sales.test-world'
import { type CheckoutDeps, finishCheckout, startCheckout } from './checkout'
import { checkDueCheckouts } from './checkout-sweep'
import { processEvent } from './events'
import { moneyWorld, paystackReceipts, transactionsOf } from './money.test-world'
import { linkFactsBySales, payLinkOf } from './pay-links'

// Races on committed data (Finance slice 12 plan §9 "Races and idempotency"): the pay page's
// callback, the webhook's follow-up and the checkout sweep meeting on one paid checkout on
// parallel connections. The reference's lock and paystack_transactions' unique key keep it one
// transaction, one receipt and one email; the checkout ends paid. Every checkout here ends paid,
// so no open one is left for another file's sweep.

const T = { timeout: 120_000 }

async function committedCheckout(amount: string) {
  const w = await db.transaction((tx) => moneyWorld(tx))
  const fake = createFakeTransport({ origin: env.WEB_ORIGIN })
  const deps: CheckoutDeps = {
    db,
    transport: fake,
    liveKeys: false,
    today: TODAY,
    webOrigin: env.WEB_ORIGIN,
    checkoutHosts: ['checkout.paystack.com'],
  }
  const url = await payLinkOf(db, w.org.id, w.adaezeSale)
  const token = url?.split('/pay/')[1] ?? ''
  const [f] = await linkFactsBySales(db, w.org.id, [w.adaezeSale])
  if (!f?.linkId || !f.email) throw new Error('no link')
  const link = { ...f, linkId: f.linkId, email: f.email }
  const s = await startCheckout(deps, link, token, amount)
  if (s.kind !== 'redirect') throw new Error('not started')
  const reference = decodeURIComponent(s.url.split('/').at(-1) ?? '')
  const k = fake.checkouts.get(reference)
  if (!k) throw new Error('no fake checkout')
  k.state = 'paid'
  k.paidAt = new Date().toISOString()
  return { w, deps, link, reference }
}

describe('one paid checkout, three callers at once', T, () => {
  it('callback, webhook and sweep: one transaction, one receipt, one email, paid', async () => {
    const { w, deps, link, reference } = await committedCheckout('120000.00')
    const eventId = await w.store(
      { reference, id: '5100000001', amountKobo: '12000000', customerCode: 'CUS_card' },
      { on: db },
    )
    // Due for the sweep now.
    await db.execute(sql`update paystack_checkouts set next_check_at = now()
      where organization_id = ${w.org.id} and reference = ${reference}`)
    const eventDeps = { ...deps, mailer: w.mailer, storage: w.storage }
    const [callback] = await Promise.all([
      finishCheckout(deps, link, reference),
      processEvent(eventDeps, w.org.id, eventId),
      checkDueCheckouts(eventDeps),
      finishCheckout(deps, link, reference),
    ])
    expect(callback.kind).toBe('received')
    expect(await transactionsOf(db, w.org.id)).toHaveLength(1)
    const receipts = await paystackReceipts(db, w.org.id)
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.amount).toBe('120000.00')
    // The callback's receipt is emailed by the page's follow-up (not run here); the webhook and
    // the sweep email only what they made fresh: at most one email between them.
    expect(w.mailer.messages.filter((m) => m.tag === 'receipt').length).toBeLessThanOrEqual(1)
    const k = await db.execute<{ status: string }>(sql`select status::text as status
      from paystack_checkouts where organization_id = ${w.org.id} and reference = ${reference}`)
    expect(k.rows[0]?.status).toBe('paid')
  })

  it('two sweeps never take one checkout (SKIP LOCKED)', async () => {
    const { w, deps, reference } = await committedCheckout('5000.00')
    await db.execute(sql`update paystack_checkouts set next_check_at = now()
      where organization_id = ${w.org.id} and reference = ${reference}`)
    const eventDeps = { ...deps, mailer: w.mailer, storage: w.storage }
    await Promise.all([checkDueCheckouts(eventDeps), checkDueCheckouts(eventDeps)])
    const k = await db.execute<{ status: string; attempts: number }>(sql`
      select status::text as status, attempts from paystack_checkouts
      where organization_id = ${w.org.id} and reference = ${reference}`)
    expect(k.rows[0]).toEqual({ status: 'paid', attempts: 1 })
    expect(await paystackReceipts(db, w.org.id)).toHaveLength(1)
  })
})

import { toKobo } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import type { VerifiedTransaction } from '@/integrations/paystack/gateway'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startCheckout } from './checkout'
import { paidAtOn } from './money.test-world'
import { type PayWorld, payWorld, receiptsOf } from './pay.test-world'
import { linkFactsBySales } from './pay-links'
import { settleReference } from './settle'

// Finance slice 12 PR 2 (plan §9 "Settling"; decision 0091): a card payment is found by our own
// reference `vnt-<checkout id>` in this company's own paystack_checkouts. The metadata is only a
// cross-check: disagreeing is checkout_mismatch; a vnt- reference with no checkout here (another
// company's, or none) is not_from_vento. Checked again under the locks: the amount Paystack
// confirmed must be the checkout's, and the sale must still take money.

const T = { timeout: 120_000 }

/** A checkout on Adaeze's sale for `amount`, started as the POST does; its row. */
async function open(w: PayWorld, amount = '50000.00', saleId = w.adaezeSale) {
  const tx = w.db
  const token = await w.tokenOf(saleId)
  const [f] = (await linkFactsBySales(tx, w.org.id, [saleId])).values()
  if (!f?.linkId || !f.email) throw new Error('no link')
  const s = await startCheckout(
    w.checkoutDeps(),
    { ...f, linkId: f.linkId, email: f.email },
    token,
    amount,
  )
  if (s.kind !== 'redirect') throw new Error('not started')
  const reference = decodeURIComponent(s.url.split('/').at(-1) ?? '')
  return w.checkoutOf(reference)
}

/** What Paystack's Verify answers for a card payment of `naira` on `reference`. */
function card(
  reference: string,
  naira: string,
  metadata: Record<string, string> | null,
  o: Partial<VerifiedTransaction> = {},
): VerifiedTransaction {
  return {
    id: String(5_000_000_000 + Math.floor(Math.random() * 1e6)),
    reference,
    status: 'success',
    domain: 'test',
    amountKobo: toKobo(naira),
    requestedAmountKobo: toKobo(naira),
    feesKobo: '75000',
    currency: 'NGN',
    paidAt: paidAtOn(TODAY),
    channel: 'card',
    customerCode: 'CUS_card',
    receiverAccountNumber: null,
    senderName: null,
    narration: null,
    metadata,
    ...o,
  }
}

const settle = (w: PayWorld, v: VerifiedTransaction) =>
  settleReference(w.checkoutDeps(w.answerBy(v)), { ...w.lineage, reference: v.reference })

async function queuedReason(tx: DbOrTx, organizationId: string, id: string) {
  const r = await tx.execute<{
    reason: string
    subscription_id: string | null
    contact_id: string | null
  }>(sql`
    select reason::text as reason, subscription_id, contact_id from unmatched_money
    where organization_id = ${organizationId} and id = ${id}`)
  return r.rows[0]
}

async function transactionOf(tx: DbOrTx, organizationId: string, id: string) {
  const r = await tx.execute<{ checkout_id: string | null; virtual_account_id: string | null }>(sql`
    select checkout_id, virtual_account_id from paystack_transactions
    where organization_id = ${organizationId} and id = ${id}`)
  return r.rows[0]
}

describe('a card payment on our own checkout', T, () => {
  it("receipts on the checkout's sale, links the transaction, marks the checkout paid", () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const k = await open(w, '2479167.00')
      const meta = { vento_checkout: k.id, vento_subscription: w.adaezeSale }
      const s = await settle(w, card(k.reference, '2479167.00', meta))
      expect(s.kind).toBe('receipted')
      if (s.kind !== 'receipted') return
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toMatchObject([
        { amount: '2479167.00', method: 'card' },
      ])
      expect(await transactionOf(tx, w.org.id, s.transactionId)).toEqual({
        checkout_id: k.id,
        virtual_account_id: null,
      })
      expect(await w.checkoutOf(k.reference)).toMatchObject({ status: 'paid', next_check_at: null })
      // A second settle (the webhook after the callback) changes nothing.
      const again = await settle(w, card(k.reference, '2479167.00', meta))
      expect(again).toMatchObject({ kind: 'receipted', fresh: false })
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))

  it('no metadata at all still settles by our reference', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const k = await open(w)
      expect((await settle(w, card(k.reference, '50000.00', null))).kind).toBe('receipted')
    }))

  it.each([
    [
      'another checkout id',
      (_k: { id: string }, sale: string) => ({
        vento_checkout: '01940000-0000-7000-8000-000000000009',
        vento_subscription: sale,
      }),
    ],
    [
      'another sale',
      (k: { id: string }) => ({
        vento_checkout: k.id,
        vento_subscription: '01940000-0000-7000-8000-0000000000bb',
      }),
    ],
  ])('metadata naming %s is checkout_mismatch: queued, never guessed', (_, meta) =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const k = await open(w)
      const s = await settle(w, card(k.reference, '50000.00', meta(k, w.adaezeSale)))
      expect(s.kind).toBe('queued')
      if (s.kind !== 'queued') return
      expect((await queuedReason(tx, w.org.id, s.unmatchedId))?.reason).toBe('checkout_mismatch')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(0)
    }),
  )

  it('a vnt- reference with no checkout here is not_from_vento', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ref = 'vnt-01940000-0000-7000-8000-00000000000a'
      const s = await settle(w, card(ref, '50000.00', { vento_checkout: ref.slice(4) }))
      expect(s.kind).toBe('queued')
      if (s.kind !== 'queued') return
      expect((await queuedReason(tx, w.org.id, s.unmatchedId))?.reason).toBe('not_from_vento')
    }))

  it('a card payment that is not ours at all (no vnt- reference) is not_from_vento', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const s = await settle(w, card('T_somebody_elses', '50000.00', null))
      expect(s.kind).toBe('queued')
      if (s.kind !== 'queued') return
      expect((await queuedReason(tx, w.org.id, s.unmatchedId))?.reason).toBe('not_from_vento')
    }))

  it("Paystack confirming another amount is amount_differs on the checkout's sale", () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const k = await open(w, '50000.00')
      const meta = { vento_checkout: k.id, vento_subscription: w.adaezeSale }
      const s = await settle(w, card(k.reference, '5000.00', meta))
      expect(s.kind).toBe('queued')
      if (s.kind !== 'queued') return
      expect(await queuedReason(tx, w.org.id, s.unmatchedId)).toEqual({
        reason: 'amount_differs',
        subscription_id: w.adaezeSale,
        contact_id: w.adaeze.id,
      })
      // Settled either way: the sweep stops checking it.
      expect((await w.checkoutOf(k.reference)).status).toBe('paid')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(0)
    }))

  it('a sale cancelled after the checkout started is sale_closed: money held, not lost', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const k = await open(w)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      const meta = { vento_checkout: k.id, vento_subscription: w.adaezeSale }
      const s = await settle(w, card(k.reference, '50000.00', meta))
      expect(s.kind).toBe('queued')
      if (s.kind !== 'queued') return
      expect((await queuedReason(tx, w.org.id, s.unmatchedId))?.reason).toBe('sale_closed')
    }))
})

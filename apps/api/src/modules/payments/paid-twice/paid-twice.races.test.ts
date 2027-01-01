import { lagosTodayIso, toKobo } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { env } from '@/env'
import { createFakeTransport } from '@/integrations/paystack/fake'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paidAtOn } from '@/modules/finance/paystack/money/money.test-world'
import { payWorld, receiptsOf } from '@/modules/finance/paystack/money/pay.test-world'
import { resolveWorld } from '@/modules/finance/paystack/money/resolve.test-world'
import { settleReference } from '@/modules/finance/paystack/money/settle'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'

// Three ways to get paid B3b (plan §11 "Paystack down, then paid both ways", B3 tests): a bank
// receipt and a Paystack receipt racing on one sale make exactly one Paid twice?, whichever
// commits first (both take the sale's money lock, so the second sees the first); and the plan's
// own story end to end on the payment page, with a Paystack that never answers. No test reaches
// Paystack: Verify is scripted.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

describe('two receipts racing on one sale', T, () => {
  it('one Paid twice?, whichever wins', async () => {
    const w = await db.transaction((tx) => resolveWorld(tx))
    const input = {
      subscriptionId: w.adaezeSale,
      amount: AMOUNT,
      currency: 'NGN' as const,
      receivedOn: TODAY,
      method: 'bank_transfer' as const,
      collectionAccountId: w.wema,
      bankReference: null,
      note: null,
      fx: null,
      // Both amounts fall on the deposit, so the preview holds whichever lands first.
      expectedAllocation: await expectedAllocation(db, w.org.id, w.adaezeSale, AMOUNT, TODAY),
      duplicateOf: null,
      emailReceipt: false,
    }
    const finance = clientAs(db, w.tunde.user, {
      activeOrganizationId: w.org.id,
      storage: w.storage,
    })
    const t = w.transfer(AMOUNT)
    const out = await Promise.allSettled([
      finance.client.finance.receipts.record(input),
      settleReference(w.deps(w.answer(t), { db }), { ...w.lineage, reference: t.reference }),
    ])
    expect(out.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled'])
    const r = await db.execute<{ n: number; first_paystack: boolean }>(sql`
      select count(*)::int as n, bool_and(f.paystack_transaction_id is not null) as first_paystack
      from paid_twice_checks c
      join receipts f on f.organization_id = c.organization_id and f.id = c.first_receipt_id
      where c.organization_id = ${w.org.id}`)
    expect(r.rows[0]?.n).toBe(1)
    // Either may be first: the check names whichever was there.
    expect(typeof r.rows[0]?.first_paystack).toBe('boolean')
  })
})

/** Paystack's checkout start never answering (plan §8.9): the page falls back to the bank. */
function silentStart(): PaystackTransport {
  const fake = createFakeTransport({ origin: env.WEB_ORIGIN })
  return {
    kind: 'scripted',
    bind: (key, scope) => ({
      ...fake.bind(key, scope),
      initializeTransaction: () => new Promise(() => {}),
    }),
  }
}

describe('Paystack down, then paid both ways', T, () => {
  it('bank account → I’ve sent it → the old checkout verifies → Finance records the bank one: two receipts, one Paid twice?, no refund', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true, transport: silentStart(), startBudgetMs: 50 })
      const token = await w.tokenOf()
      const form = (body: Record<string, string>, path = '') =>
        w.app.request(`/pay/${token}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin: env.WEB_ORIGIN },
          body: new URLSearchParams(body).toString(),
        })
      // 1. Card: Paystack says nothing, so the page shows the bank account.
      const down = await form({ amount: AMOUNT })
      expect(down.headers.get('location')).toBe(`/pay/${token}?down=1`)
      // 2. The buyer pays the bank and presses I've sent it.
      const sent = await form(
        { amount: AMOUNT, sentOn: lagosTodayIso(), bankReference: '' },
        '/sent',
      )
      expect(sent.status).toBe(303)
      const k = await tx.execute<{ reference: string; notice: string }>(sql`
        select c.reference, n.id as notice from paystack_checkouts c, transfer_notices n
        where c.organization_id = ${w.org.id} and n.organization_id = ${w.org.id}`)
      const started = k.rows[0]
      if (!started) throw new Error('no checkout or notice')
      // 3. The card payment went through after all: the sweep's Verify finds it.
      const card = {
        id: '5000000001',
        reference: started.reference,
        status: 'success' as const,
        domain: 'test' as const,
        amountKobo: toKobo(AMOUNT),
        requestedAmountKobo: toKobo(AMOUNT),
        feesKobo: '75000',
        currency: 'NGN',
        paidAt: paidAtOn(TODAY),
        channel: 'card',
        customerCode: 'CUS_card',
        receiverAccountNumber: null,
        senderName: null,
        narration: null,
        metadata: null,
      }
      const settled = await settleReference(w.checkoutDeps(w.answerBy(card)), {
        ...w.lineage,
        reference: started.reference,
      })
      expect(settled.kind).toBe('receipted')
      // 4. Finance sees the money in Wema and records it from the notice.
      const input = await w.input(w.adaezeSale, AMOUNT, { email: false })
      await w.client(w.tunde.user).client.finance.receipts.record({
        ...input,
        transferNoticeId: started.notice,
        seenInBank: true,
      })
      expect((await receiptsOf(tx, w.org.id, w.adaezeSale)).map((r) => r.method)).toEqual([
        'card',
        'bank_transfer',
      ])
      const checks = await w.client(w.tunde.user).client.payments.paidTwiceChecks({})
      expect(checks.items).toMatchObject([
        { amount: AMOUNT, first: { throughPaystack: true }, notice: { id: started.notice } },
      ])
      // Nothing is refunded or reversed: the second payment is credit on the sale.
      const kept = await tx.execute<{ n: number }>(sql`select count(*)::int as n from receipts
        where organization_id = ${w.org.id} and status = 'reversed'`)
      expect(kept.rows[0]?.n).toBe(0)
    }))
})

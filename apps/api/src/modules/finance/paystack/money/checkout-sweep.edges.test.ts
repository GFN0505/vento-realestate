import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { paystackFailure, scriptedGateway } from '@/integrations/paystack/scripted'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { allowedRedirect, startCheckout } from './checkout'
import { checkDueCheckouts } from './checkout-sweep'
import { processEvent } from './events'
import { type PayWorld, payWorld, receiptsOf } from './pay.test-world'
import { linkFactsBySales } from './pay-links'

// Finance slice 12 PR 2 (plan §2 rule 13, §9 "Checkout sweep"; decision 0091): the checks when
// Paystack stops answering, the command with the feature off, a webhook after expiry, and which
// addresses a buyer may be sent to.

const T = { timeout: 120_000 }

async function open(w: PayWorld, amount = '50000.00') {
  const token = await w.tokenOf()
  const [f] = await linkFactsBySales(w.db, w.org.id, [w.adaezeSale])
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

/** A checkout that has had its 2, 10 and 60 minute checks and is due its 24 hour one. */
async function atLastCheck(w: PayWorld) {
  const reference = await open(w)
  await w.age(reference, 24 * 60)
  await w.db.execute(sql`update paystack_checkouts set attempts = 3, next_check_at = now()
    where organization_id = ${w.org.id} and reference = ${reference}`)
  return reference
}

const down = () => scriptedGateway({ verifyTransaction: [paystackFailure('unavailable', 503)] })

describe('Paystack not answering at the 24 hour check', T, () => {
  it('is tried again in an hour, not a minute', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const reference = await atLastCheck(w)
      await checkDueCheckouts(w.deps(down()))
      const r = await tx.execute<{ m: number }>(sql`select
          round(extract(epoch from next_check_at - now()) / 60)::int as m
        from paystack_checkouts where organization_id = ${w.org.id} and reference = ${reference}`)
      expect(r.rows[0]?.m).toBe(60)
    }))

  it('a ten minute outage does not use up a paid checkout’s checks', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const reference = await atLastCheck(w)
      w.pay(reference)
      // Ten minutes of per-minute sweeps with Paystack down, then it answers again.
      for (let minute = 0; minute < 10; minute += 1) {
        await checkDueCheckouts(w.deps(down()))
        await w.age(reference, 1)
      }
      await w.age(reference, 60)
      await checkDueCheckouts(w.deps(w.fake))
      expect((await w.checkoutOf(reference)).status).toBe('paid')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))
})

describe('the sweep command with finance.paystack off', T, () => {
  it('checks the started checkout, starts none, and prints counts only', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const reference = await open(w)
      w.pay(reference)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      await w.age(reference, 2)
      const io = memoryIo([])
      const code = await runCommand('finance', ['paystack-sweep'], {
        db: tx,
        io,
        operator: 'cron@api-1',
        mailer: createMemoryTransport(),
        storage: createMemoryStorage(),
        paystack: w.fake,
        now: () => new Date(),
        scheduled: true,
      })
      expect(code).toBe(0)
      const line = io.output.at(-1) ?? ''
      expect(line).toContain(
        "Card checkouts checked: 1 (paid 1, expired 0, waiting 0, Paystack didn't answer 0).",
      )
      expect(line).not.toMatch(/Victoria|Adaeze|vnt-/)
      expect(w.fake.checkouts.size).toBe(1)
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))
})

describe('the webhook after a checkout expired', T, () => {
  it('receipts the payment on the sale', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const reference = await open(w)
      await tx.execute(sql`update paystack_checkouts set status = 'expired', next_check_at = null
        where organization_id = ${w.org.id}`)
      // What Verify answers for the card payment, and the webhook's signed copy of it.
      const k = w.fake.checkouts.get(reference)
      if (!k) throw new Error('no fake checkout')
      const paid = w.transfer('50000.00', {
        reference,
        channel: 'card',
        customerCode: 'CUS_card',
        receiverAccountNumber: null,
        metadata: { ...k.input.metadata },
      })
      const eventId = await w.store(paid)
      expect(await processEvent(w.deps(w.answer(paid)), w.org.id, eventId)).toBe('verified')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))
})

describe('where a buyer may be sent', () => {
  const deps = {
    transport: scriptedGateway(),
    webOrigin: env.WEB_ORIGIN,
    checkoutHosts: ['checkout.paystack.com'],
  } as unknown as Parameters<typeof allowedRedirect>[1]

  it.each([
    ['https://checkout.paystack.com/abc', true],
    ['https://CHECKOUT.PAYSTACK.COM/abc', true],
    ['http://checkout.paystack.com/abc', false],
    ['https://user@checkout.paystack.com/abc', false],
    ['https://user:pw@checkout.paystack.com/abc', false],
    ['https://evil.checkout.paystack.com/abc', false],
    ['https://checkout.paystack.com@evil.example/abc', false],
    ['javascript:alert(1)', false],
    ['//checkout.paystack.com/abc', false],
    ['not a url', false],
  ])('%s: %s', (url, ok) => {
    expect(allowedRedirect(url, deps, 'vnt-x')).toBe(ok)
  })
})

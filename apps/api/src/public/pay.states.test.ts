import { PAY_PAGE_WORDS as W } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import type { PaystackTransport, VerifiedTransaction } from '@/integrations/paystack/gateway'
import { scriptedGateway } from '@/integrations/paystack/scripted'
import { createRateLimiter } from '@/lib/rate-limit'
import {
  type PayWorld,
  payWorld,
  receiptsOf,
} from '@/modules/finance/paystack/money/pay.test-world'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'

// Finance slice 12 PR 2 (plan §9 "Pay page"): the edges of the amount, the callback's other
// states, a link whose sale has been paid off, one organization's link against another's
// checkout, the body cap and the admin host.

const T = { timeout: 120_000 }

const checkouts = async (tx: DbOrTx, organizationId: string) =>
  (
    await tx.execute<{ amount: string; status: string }>(sql`select amount::text as amount,
      status::text as status from paystack_checkouts where organization_id = ${organizationId}
      order by created_at, id`)
  ).rows

async function start(w: PayWorld, token: string, amount: string) {
  const res = await w.post(token, amount)
  expect(res.status).toBe(303)
  return w.referenceOf(res)
}

const done = (w: PayWorld, token: string, reference: string) =>
  w.app.request(`/pay/${token}/done?reference=${reference}`)

async function replica(tx: DbOrTx, q: ReturnType<typeof sql>) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** The same world over another Paystack, with a callback budget. */
const appOn = (tx: DbOrTx, w: PayWorld, paystack: PaystackTransport, budget: number) =>
  createApp({
    db: tx as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: w.mailer,
    storage: w.storage,
    paystack,
    webhookFollowUp: null,
    rateLimiter: createRateLimiter(false),
    publicRateLimiter: createRateLimiter(false),
    payFinishBudgetMs: budget,
  })

describe('POST /pay/:token amounts', T, () => {
  it.each(['abc', '1e5', 'Infinity', 'NaN', '100.001', '0', '1000000000000'])(
    'refuses %s and starts nothing',
    (amount) =>
      withRollback(async (tx) => {
        const w = await payWorld(tx)
        const res = await w.post(await w.tokenOf(), amount)
        expect(res.status).toBe(422)
        expect(await checkouts(tx, w.org.id)).toEqual([])
      }),
  )

  it('keeps kobo exactly: ₦100.01 goes to Paystack as 10001 kobo', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const reference = await start(w, await w.tokenOf(), '100.01')
      expect(w.fake.checkouts.get(reference)?.input.amountKobo).toBe('10001')
      expect(await checkouts(tx, w.org.id)).toEqual([{ amount: '100.01', status: 'open' }])
    }))

  it('after a part-payment the most is what is left: the old balance is refused', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      w.pay(reference)
      await done(w, token, reference)
      await w.settled()
      const over = await w.post(token, '84950000.01')
      expect(over.status).toBe(422)
      expect(await over.text()).toContain('₦84,950,000.00 left on this sale.')
      expect((await w.post(token, '84950000.00')).status).toBe(303)
    }))

  it('a body over 4 KB is refused with 413 and starts nothing', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const res = await w.post(await w.tokenOf(), '1'.repeat(5000))
      expect(res.status).toBe(413)
      expect(await checkouts(tx, w.org.id)).toEqual([])
    }))

  it('a form posted without the amount field asks for it', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const res = await w.app.request(`/pay/${token}`, {
        method: 'POST',
        headers: { origin: env.WEB_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ amount: '50000' }),
      })
      expect(res.status).toBe(422)
      expect(await checkouts(tx, w.org.id)).toEqual([])
    }))
})

describe('a used link and the callback’s other states', T, () => {
  it('paid off in full: the pay page is gone, its done page still shows the receipt', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '85000000.00')
      w.pay(reference)
      expect(await (await done(w, token, reference)).text()).toContain(W.receivedTitle)
      await w.settled()
      for (const res of [await w.app.request(`/pay/${token}`), await w.post(token, '100')]) {
        expect(res.status).toBe(404)
        expect(await res.text()).toContain(W.gone)
      }
      expect((await done(w, token, reference)).status).toBe(200)
      expect(await checkouts(tx, w.org.id)).toHaveLength(1)
    }))

  it('paid after the checkout expired: the callback still receipts it', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      await tx.execute(sql`update paystack_checkouts set status = 'expired', next_check_at = null
        where organization_id = ${w.org.id}`)
      w.pay(reference)
      expect(await (await done(w, token, reference)).text()).toContain(W.receivedTitle)
      await w.settled()
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))

  it('two checkouts for the whole balance, both paid: no naira is lost', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const first = await start(w, token, '85000000.00')
      const second = await start(w, token, '85000000.00')
      w.pay(first)
      w.pay(second)
      await done(w, token, first)
      await done(w, token, second)
      await w.settled()
      const total = await tx.execute<{ n: string }>(sql`select
          (select coalesce(sum(amount), 0) from receipts
             where organization_id = ${w.org.id} and paystack_transaction_id is not null)
          + (select coalesce(sum(amount), 0) from unmatched_money
             where organization_id = ${w.org.id}) as n`)
      expect(Number(total.rows[0]?.n)).toBe(170_000_000)
    }))

  it('the sale cancelled before the buyer returns: received, Finance in touch (receipt or refund)', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      w.pay(reference)
      await replica(
        tx,
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
      )
      const res = await done(w, token, reference)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('<span>₦50,000.00</span>')
      expect(html).toContain(
        W.receivedClosed('Victoria Gardens Dev. Ltd', reference).replaceAll("'", '&#39;'),
      )
      expect(html).not.toContain('match it')
      expect(html).not.toContain('RCT-')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(0)
    }))

  it('the feature turned off mid-payment: the callback still receipts the money', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      w.pay(reference)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      expect(await (await done(w, token, reference)).text()).toContain(W.receivedTitle)
      await w.settled()
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))

  it('Paystack not answering within the budget: confirming', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      const gateway = scriptedGateway()
      const hanging: PaystackTransport = {
        kind: 'scripted',
        bind: (key) => ({
          ...gateway.bind(key),
          verifyTransaction: () => new Promise<never>(() => {}),
        }),
      }
      const res = await appOn(tx, w, hanging, 20).request(
        `/pay/${token}/done?reference=${reference}`,
      )
      expect(res.status).toBe(200)
      expect(await res.text()).toContain(W.confirmingTitle)
    }))

  // Finance slice 12 PR 2 review: money Vento can't confirm is never "not completed" (no retry,
  // no promise), and a callback that can't check says don't pay again, with Check again.
  it.each([
    ['reversed', { status: 'reversed' }],
    ['a payment in the other mode', { domain: 'live' }],
    ['another reference', { reference: 'vnt-0190f0f0-0000-7000-8000-000000000000' }],
  ])('Paystack answers %s: we couldn’t confirm it, no Try again', (_why, change) =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      w.pay(reference)
      {
        const bent: PaystackTransport = {
          kind: 'scripted',
          bind: (key, scope) => {
            const real = w.fake.bind(key, scope)
            return {
              ...real,
              verifyTransaction: async (ref: string) => {
                const r = await real.verifyTransaction(ref)
                return r.ok
                  ? { ok: true, data: { ...r.data, ...change } as VerifiedTransaction }
                  : r
              },
            }
          },
        }
        const res = await appOn(tx, w, bent, 5000).request(
          `/pay/${token}/done?reference=${reference}`,
        )
        expect(res.status).toBe(200)
        const html = await res.text()
        expect(html.match(/<h1>.*?<\/h1>/)?.[0]).toBe(
          `<h1>${W.unconfirmedTitle.replaceAll("'", '&#39;')}</h1>`,
        )
        expect(html).toContain(
          W.unconfirmed('Victoria Gardens Dev. Ltd', reference).replaceAll("'", '&#39;'),
        )
        expect(html).not.toContain(W.tryAgain)
        expect(html).not.toContain(W.notCompletedTitle)
      }
    }),
  )

  it('confirming offers Check again and says not to pay again', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      const hanging: PaystackTransport = {
        kind: 'scripted',
        bind: (key, scope) => ({
          ...w.fake.bind(key, scope),
          verifyTransaction: () => new Promise<never>(() => {}),
        }),
      }
      const html = await (
        await appOn(tx, w, hanging, 20).request(`/pay/${token}/done?reference=${reference}`)
      ).text()
      expect(html).toContain('You don&#39;t need to pay again.')
      expect(html).toContain(`href="/pay/${token}/done?reference=${reference}">${W.checkAgain}</a>`)
    }))

  it('the callback over its limit: don’t pay again, Check again (not Try again)', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { limiter: createRateLimiter(true) })
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      let res: Response | null = null
      for (let i = 0; i < 40; i += 1) {
        res = await w.app.request(`/pay/${token}/done?reference=${reference}`)
        if (res.status === 429) break
      }
      expect(res?.status).toBe(429)
      const html = (await res?.text()) ?? ''
      expect(html).toContain(W.checkFailed.replaceAll("'", '&#39;'))
      expect(html).toContain(`href="/pay/${token}/done?reference=${reference}"`)
      expect(html).toContain(W.checkAgain)
      expect(html).toContain('content="light dark"')
    }))

  it('the pay page over its limit gets Try again back to the page', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { limiter: createRateLimiter(true) })
      const token = await w.tokenOf()
      let res: Response | null = null
      for (let i = 0; i < 40; i += 1) {
        res = await w.app.request(`/pay/${token}`)
        if (res.status === 429) break
      }
      expect(res?.status).toBe(429)
      const html = (await res?.text()) ?? ''
      expect(html).toContain(W.tooMany)
      expect(html).toContain(`href="/pay/${token}">${W.tryAgain}`)
    }))

  it('a payment that lands late is still emailed (deliver is chained onto the settle)', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      w.pay(reference)
      // Verify answers after the page's budget: the page says confirming, the settle goes on.
      const slow: PaystackTransport = {
        kind: 'scripted',
        bind: (key, scope) => {
          const real = w.fake.bind(key, scope)
          return {
            ...real,
            verifyTransaction: (ref: string) =>
              new Promise((resolve) => setTimeout(() => resolve(real.verifyTransaction(ref)), 150)),
          }
        },
      }
      const after: Promise<void>[] = []
      const app = createApp({
        db: tx as Parameters<typeof createApp>[0]['db'],
        auth: {} as Auth,
        mailer: w.mailer,
        storage: w.storage,
        paystack: slow,
        webhookFollowUp: null,
        rateLimiter: createRateLimiter(false),
        publicRateLimiter: createRateLimiter(false),
        payAfterResponse: (work) => {
          after.push(work())
        },
        payFinishBudgetMs: 20,
      })
      const res = await app.request(`/pay/${token}/done?reference=${reference}`)
      expect(await res.text()).toContain(W.confirmingTitle)
      await new Promise((r) => setTimeout(r, 1500))
      await Promise.all(after)
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
      expect(w.mailer.to('adaeze.okonkwo@example.com').length).toBeGreaterThan(0)
    }))

  it('only trxref in the address is read the same as reference', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      const res = await w.app.request(`/pay/${token}/done?trxref=${reference}`)
      expect(await res.text()).toContain(W.notCompletedTitle)
    }))

  it('a checkout Initialize refused: not completed, without asking Paystack', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await start(w, token, '50000')
      await tx.execute(sql`update paystack_checkouts set status = 'failed', next_check_at = null
        where organization_id = ${w.org.id}`)
      const silent = scriptedGateway()
      const res = await appOn(tx, w, silent, 1000).request(
        `/pay/${token}/done?reference=${reference}`,
      )
      expect(await res.text()).toContain(W.notCompletedTitle)
      expect(silent.calls).toHaveLength(0)
    }))
})

describe('one organization’s link never reaches another’s', T, () => {
  it('its page and checkout are its own; the other’s reference is a 404', () =>
    withRollback(async (tx) => {
      const a = await payWorld(tx)
      const b = await payWorld(tx)
      const tokenA = await a.tokenOf()
      const tokenB = await b.tokenOf()
      const referenceA = await start(a, tokenA, '50000')
      a.pay(referenceA)
      const crossed = await done(b, tokenB, referenceA)
      expect(crossed.status).toBe(404)
      await start(b, tokenB, '100')
      expect(await checkouts(tx, a.org.id)).toEqual([{ amount: '50000.00', status: 'open' }])
      expect(await checkouts(tx, b.org.id)).toEqual([{ amount: '100.00', status: 'open' }])
      expect(await receiptsOf(tx, a.org.id, a.adaezeSale)).toHaveLength(0)
    }))

  it('production never mounts the fake checkout page, even with the fake transport', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const reference = await start(w, await w.tokenOf(), '50000')
      const path = `/api/fake-paystack/checkout/${reference}`
      expect((await w.app.request(path)).status).toBe(200)
      const was = env.NODE_ENV
      env.NODE_ENV = 'production'
      try {
        const res = await appOn(tx, w, w.fake, 1000).request(path)
        expect(res.status).toBe(404)
      } finally {
        env.NODE_ENV = was
      }
    }))

  it('the admin host never serves the pay page or the fake checkout', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const headers = { host: new URL(env.ADMIN_ORIGIN).host }
      for (const path of [`/pay/${token}`, `/api/fake-paystack/checkout/vnt-x`]) {
        const res = await w.app.request(path, { headers })
        expect(res.status).toBe(404)
        expect(await res.text()).not.toContain('Victoria')
      }
    }))
})

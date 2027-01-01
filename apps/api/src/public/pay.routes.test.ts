import { PAY_PAGE_WORDS as W } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { brandings } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import {
  type PayWorld,
  payWorld,
  receiptsOf,
} from '@/modules/finance/paystack/money/pay.test-world'
import { hashPayToken } from '@/modules/finance/paystack/money/pay-links'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createReadyFile, setOverride } from '@/test/factories'
import { throwingDb } from '@/test/throwing-db'
import { loggedPath } from './price-sheet.routes'

// The card payment link's public pages over HTTP (Finance slice 12 plan §4, §9 "Pay page";
// decisions 0090, 0091): the page with what's due and the amount's limits; the POST starting a
// checkout and sending the buyer to Paystack only; the callback's states; one identical neutral
// 404 for every dead cause; limits before any read; the headers on every answer; no cookie; no
// buyer's name or email in a page; a POST from another origin refused.

const T = { timeout: 120_000 }

function expectGuardHeaders(res: Response) {
  expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('referrer-policy')).toBe('same-origin')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('content-security-policy')).toMatch(
    /^default-src 'none'; img-src 'self'; style-src 'nonce-[A-Za-z0-9+/=]+'; script-src 'nonce-[A-Za-z0-9+/=]+'; form-action 'self' https:\/\/checkout\.paystack\.com; base-uri 'none'; frame-ancestors 'none'$/,
  )
  expect(res.headers.get('set-cookie')).toBeNull()
}

/** The page with this request's nonce and the token taken out, so two answers compare. */
const neutralBody = async (res: Response, token = '') =>
  (await res.text()).replace(/nonce="[^"]*"/g, 'nonce=""').replaceAll(token || '\u0000', '<t>')

const NEVER_SHOWN = ['Adaeze', 'Okonkwo', 'adaeze.', '9930', 'CUS_']

function expectNoBuyer(html: string) {
  for (const word of NEVER_SHOWN) expect(html).not.toContain(word)
}

const bare = (limiter: RateLimiter) =>
  createApp({
    db: throwingDb() as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    rateLimiter: limiter,
    publicRateLimiter: limiter,
  })

async function started(w: PayWorld, token: string, amount = '50000') {
  const res = await w.post(token, amount)
  expect(res.status).toBe(303)
  return w.referenceOf(res)
}

const checkoutsCount = async (tx: DbOrTx, organizationId: string) =>
  (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from paystack_checkouts
      where organization_id = ${organizationId}`)
  ).rows[0]?.n

describe('GET /pay/:token', T, () => {
  it("shows what's due, the limits and the company's own bank accounts; no buyer details", () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const res = await w.app.request(`/pay/${token}`)
      expect(res.status).toBe(200)
      expectGuardHeaders(res)
      const html = await res.text()
      expect(html).toContain('<title>Pay Victoria Gardens Dev. Ltd</title>')
      expect(html).toMatch(
        /<p class="due">Next due \d{1,2} \w{3} \d{4}<\/p><p class="big">₦25,500,000\.00<\/p>/,
      )
      expect(html).toContain('value="25,500,000.00"')
      expect(html).toContain('id="pay">Pay ₦25,500,000.00</button>')
      expect(html).toContain('Between ₦100.00 and ₦85,000,000.00, your balance on this unit.')
      expect(html).toMatch(/<dt>Bank<\/dt><dd><span class="v" id="[^"]+">Wema Bank<\/span>/)
      expect(html).toMatch(
        /<dt>Account number<\/dt><dd><span class="v" id="[^"]+">0123456789<\/span>/,
      )
      expect(html).toMatch(/<dt>Narration<\/dt><dd><span class="v" id="[^"]+">SUB-\d{4}<\/span>/)
      expect(html).toContain(`action="/pay/${token}"`)
      expectNoBuyer(html)
    }))

  it('under ₦100 left: the least is what is left, never "nothing to pay"', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const first = await w.post(token, '84999950')
      const reference = w.referenceOf(first)
      w.pay(reference)
      await w.app.request(`/pay/${token}/done?reference=${reference}`)
      const html = await (await w.app.request(`/pay/${token}`)).text()
      expect(html).not.toContain(W.nothingDue('SUB').slice(0, 12))
      expect(html).toContain('value="50.00"')
      expect(html).toContain(W.amountHint('50.00', '50.00'))
      expect((await w.post(token, '49.99')).status).toBe(422)
      expect((await w.post(token, '50')).status).toBe(303)
    }))

  it('under Paystack’s ₦50.00 floor: still owed, by transfer only, no card form', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = w.referenceOf(await w.post(token, '84999960.01'))
      w.pay(reference)
      await w.app.request(`/pay/${token}/done?reference=${reference}`)
      const res = await w.app.request(`/pay/${token}`)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain(W.transferOnly('39.99').replaceAll("'", '&#39;'))
      expect(html).not.toContain('<form')
      expect(html).toMatch(/<dt>Account number<\/dt>/)
      const posted = await w.post(token, '39.99')
      expect(posted.status).toBe(422)
      expect(await checkoutsCount(tx, w.org.id)).toBe(1)
    }))

  it('serves the logo from its own cacheable route, under img-src self', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      expect((await w.app.request(`/pay/${token}/logo`)).status).toBe(404)
      expect(await (await w.app.request(`/pay/${token}`)).text()).not.toContain('<img')
      const logo = await createReadyFile(tx, w.org, {
        uploadedBy: w.org.owner,
        purpose: 'brand_logo',
        attached: true,
        storage: w.storage,
      })
      await tx.insert(brandings).values({
        organizationId: w.org.id,
        logoFileId: logo.id,
        primaryColour: '#14532D',
        updatedByUserId: w.org.owner.id,
      })
      const page = await (await w.app.request(`/pay/${token}`)).text()
      expect(page).toContain(`src="/pay/${token}/logo"`)
      expect(page).not.toContain('data:image')
      const res = await w.app.request(`/pay/${token}/logo`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expect(res.headers.get('cache-control')).toBe('private, max-age=86400')
      expect((await w.app.request('/pay/AAAAAAAAAAAAAAAAAAAAAA/logo')).status).toBe(404)
    }))

  it('carries the legal footer with the RC number', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const rc = await tx.execute<{ rc: string | null }>(sql`select rc_number as rc
        from entities where organization_id = ${w.org.id} and id = ${w.victoria.id}`)
      const html = await (await w.app.request(`/pay/${token}`)).text()
      const name = 'Victoria Gardens Dev. Ltd'
      expect(html).toContain(
        `<p class="ft">${rc.rows[0]?.rc ? `${name} · RC ${rc.rows[0].rc}` : name}</p>`,
      )
    }))

  it('a sale with nothing left says so, without a form', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update schedule_rows set voided_at = now(), void_reason = 'rescheduled'
        where organization_id = ${w.org.id} and subscription_id = ${w.adaezeSale}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const res = await w.app.request(`/pay/${token}`)
      const html = await res.text()
      expect(res.status).toBe(200)
      expect(html).toContain('Nothing is left to pay on SUB-')
      expect(html).not.toContain('<form')
    }))

  it('every dead cause is the same neutral 404 (decision 0091: both checks)', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const unknown = await w.app.request(`/pay/${'A'.repeat(22)}`)
      expect(unknown.status).toBe(404)
      expectGuardHeaders(unknown)
      const reference = await neutralBody(unknown)
      expect(reference).toContain(W.gone)
      expect(reference).not.toContain('Victoria')
      const answers: Response[] = [
        await w.app.request('/pay/short'),
        await w.app.request(`/pay/${token}/other`),
        await w.app.request(`/pay/${token}/done?reference=nope`),
        await w.app.request(
          `/pay/${token}/done?reference=vnt-01940000-0000-7000-8000-000000000000`,
        ),
      ]
      const each = async (change: () => Promise<unknown>, undo: () => Promise<unknown>) => {
        await change()
        answers.push(await w.app.request(`/pay/${token}`))
        answers.push(await w.post(token, '50000'))
        await undo()
        expect((await w.app.request(`/pay/${token}`)).status).toBe(200)
      }
      const replica = (q: ReturnType<typeof sql>) => async () => {
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx.execute(q)
        await tx.execute(sql`set local session_replication_role = origin`)
      }
      // 1. The link doesn't open: the sale ended, the company archived.
      await each(
        replica(sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`),
        replica(sql`update subscriptions set status = 'offered' where id = ${w.adaezeSale}`),
      )
      await each(
        replica(sql`update entities set status = 'archived', archived_at = now()
          where id = ${w.victoria.id}`),
        replica(sql`update entities set status = 'active', archived_at = null
          where id = ${w.victoria.id}`),
      )
      // 2. It can't take a card now: the feature off, only a test-mode connection where live keys
      //    are on, no email. (No live connection at all is pay-links.test.ts's: the
      //    connection's own checks keep a test from faking one here.)
      await each(
        () => setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false }),
        () =>
          tx.execute(sql`delete from organization_overrides where organization_id = ${w.org.id}
            and key = 'finance.paystack'`),
      )
      await each(
        async () => {
          env.PAYSTACK_LIVE_KEYS = 'on'
        },
        async () => {
          env.PAYSTACK_LIVE_KEYS = 'off'
        },
      )
      await each(
        replica(sql`update contacts set email = null where id = ${w.adaeze.id}`),
        replica(
          sql`update contacts set email = 'adaeze.okonkwo@example.com' where id = ${w.adaeze.id}`,
        ),
      )
      for (const res of answers) {
        expect(res.status).toBe(404)
        expectGuardHeaders(res)
        expect(await neutralBody(res, token)).toBe(reference)
      }
      // Nothing was started on a dead link.
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from paystack_checkouts where organization_id = ${w.org.id}`)
      expect(n.rows[0]?.n).toBe(0)
    }))
})

describe('POST /pay/:token', T, () => {
  it('starts a checkout for the amount and sends the buyer to the checkout page only', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const res = await w.post(token, '₦1,250,000.50')
      expect(res.status).toBe(303)
      expectGuardHeaders(res)
      const reference = w.referenceOf(res)
      expect(res.headers.get('location')).toBe(
        `http://localhost:5173/api/fake-paystack/checkout/${reference}`,
      )
      const k = await w.checkoutOf(reference)
      expect(k).toMatchObject({ status: 'open', amount: '1250000.50', attempts: 0 })
      expect(k.reference).toBe(`vnt-${k.id}`)
      const sent = w.fake.checkouts.get(reference)?.input
      expect(sent).toMatchObject({
        email: 'adaeze.okonkwo@example.com',
        amountKobo: '125000050',
        currency: 'NGN',
        callbackUrl: `http://localhost:5173/pay/${token}/done`,
        metadata: { vento_checkout: k.id, vento_subscription: w.adaezeSale },
      })
    }))

  it.each([
    ['99.99', W.belowMinimum('100.00')],
    ['85000000.01', W.aboveBalance('85000000.00')],
    ['12.345', W.amountUnreadable],
    ['-5', W.amountUnreadable],
    ['', W.amountUnreadable],
  ])('refuses %s with the words, the form kept, no checkout', (amount, words) =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const res = await w.post(token, amount)
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).toContain('role="alert"')
      expect(html).toContain(words.replaceAll("'", '&#39;'))
      expect(html).toContain('aria-invalid="true"')
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from paystack_checkouts where organization_id = ${w.org.id}`)
      expect(n.rows[0]?.n).toBe(0)
    }),
  )

  it('takes exactly ₦100.00 and exactly the balance', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      expect((await w.post(token, '100')).status).toBe(303)
      expect((await w.post(token, '85,000,000.00')).status).toBe(303)
    }))

  it('Paystack refusing Initialize fails the checkout and says nothing was charged', () =>
    withRollback(async (tx) => {
      const w0 = await payWorld(tx)
      const token = await w0.tokenOf()
      const refuse = scriptedGateway({
        initializeTransaction: [paystackFailure('rejected', 400)],
      })
      const w = await payWorldOn(tx, w0, refuse)
      const res = await w.post(token, '50000')
      expect(res.status).toBe(502)
      expect(await res.text()).toContain(W.startFailed.replaceAll("'", '&#39;'))
      const r = await tx.execute<{ status: string; next: string | null }>(sql`
        select status::text as status, next_check_at::text as next from paystack_checkouts
        where organization_id = ${w0.org.id}`)
      expect(r.rows).toEqual([{ status: 'failed', next: null }])
    }))

  it('Paystack not answering Initialize: the same words, and the checkout stays for the sweep', () =>
    withRollback(async (tx) => {
      const w0 = await payWorld(tx)
      const token = await w0.tokenOf()
      const down = scriptedGateway({
        initializeTransaction: [paystackFailure('unavailable', 503)],
      })
      const w = await payWorldOn(tx, w0, down)
      const res = await w.post(token, '50000')
      expect(res.status).toBe(502)
      expect(await res.text()).toContain(W.startFailed.replaceAll("'", '&#39;'))
      // Paystack may have made it: still open, its first check due (plan §8.9).
      const r = await tx.execute<{ status: string; due: boolean }>(sql`
        select status::text as status, next_check_at is not null as due from paystack_checkouts
        where organization_id = ${w0.org.id}`)
      expect(r.rows).toEqual([{ status: 'open', due: true }])
    }))

  it('refuses a redirect off the checkout host (no open redirect)', () =>
    withRollback(async (tx) => {
      const w0 = await payWorld(tx)
      const token = await w0.tokenOf()
      const evil = scriptedGateway({
        initializeTransaction: [
          paystackOk({
            authorizationUrl: 'https://checkout.paystack.com.evil.example/x',
            reference: 'x',
          }),
        ],
      })
      const w = await payWorldOn(tx, w0, evil)
      const res = await w.post(token, '50000')
      expect(res.status).toBe(502)
      expect(res.headers.get('location')).toBeNull()
    }))

  it('refuses a POST from another origin before any read', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const res = await w.post(token, '50000', 'https://evil.example')
      expect(res.status).toBe(403)
      expectGuardHeaders(res)
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from paystack_checkouts where organization_id = ${w.org.id}`)
      expect(n.rows[0]?.n).toBe(0)
    }))
})

/** The same world's app over another transport (a scripted Paystack). */
async function payWorldOn(
  tx: DbOrTx,
  w: PayWorld,
  transport: Parameters<typeof createApp>[0]['paystack'],
) {
  const app = createApp({
    db: tx as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: w.mailer,
    storage: w.storage,
    paystack: transport,
    webhookFollowUp: null,
    rateLimiter: createRateLimiter(false),
  })
  return {
    post: (token: string, amount: string) =>
      app.request(`/pay/${token}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: 'http://localhost:5173',
        },
        body: new URLSearchParams({ amount }).toString(),
      }),
  }
}

describe('GET /pay/:token/done', T, () => {
  it('paid: one card receipt on the sale, the checkout paid, the receipt emailed after', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await started(w, token, '50000')
      w.pay(reference)
      const res = await w.app.request(
        `/pay/${token}/done?trxref=${reference}&reference=${reference}`,
      )
      expect(res.status).toBe(200)
      expectGuardHeaders(res)
      const html = await res.text()
      expect(html).toMatch(/<span>₦50,000\.00<\/span>/)
      expect(html).toMatch(
        /Receipt RCT-\d{4} is on its way to a•••@example\.com\. You can close this page\./,
      )
      expectNoBuyer(html)
      await w.settled()
      const receipts = await receiptsOf(tx, w.org.id, w.adaezeSale)
      expect(receipts).toMatchObject([{ amount: '50000.00', method: 'card' }])
      expect((await w.checkoutOf(reference)).status).toBe('paid')
      expect(w.mailer.to('adaeze.okonkwo@example.com').length).toBeGreaterThan(0)
      // Back again: the same page, no second receipt.
      const again = await w.app.request(`/pay/${token}/done?reference=${reference}`)
      expect(await again.text()).toContain('Payment received')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
    }))

  it('cancelled at Paystack: not completed, nothing charged, try again', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await started(w, token)
      const res = await w.app.request(`/pay/${token}/done?reference=${reference}`)
      const html = await res.text()
      expect(html).toContain(W.notCompletedTitle)
      // Try again keeps the amount of this checkout.
      expect(html).toContain(`href="/pay/${token}?from=${reference}"`)
      const back = await (await w.app.request(`/pay/${token}?from=${reference}`)).text()
      expect(back).toContain('value="50,000.00"')
      expect(back).toContain('id="pay">Pay ₦50,000.00</button>')
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(0)
      // Left open for the sweep, which expires it later.
      expect((await w.checkoutOf(reference)).status).toBe('open')
    }))

  it("Paystack slow or down: confirming, and the sweep's check is still due", () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await started(w, token)
      w.pay(reference)
      const down = scriptedGateway({ verifyTransaction: [paystackFailure('unavailable', 503)] })
      const app = createApp({
        db: tx as Parameters<typeof createApp>[0]['db'],
        auth: {} as Auth,
        mailer: w.mailer,
        storage: w.storage,
        paystack: down,
        webhookFollowUp: null,
        rateLimiter: createRateLimiter(false),
      })
      const res = await app.request(`/pay/${token}/done?reference=${reference}`)
      expect(await res.text()).toContain(W.confirmingTitle)
      expect((await w.checkoutOf(reference)).status).toBe('open')
    }))

  it("another link's checkout reference is the neutral 404", () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      const reference = await started(w, token)
      const chidiSale = await w.sell('A-03', w.chidi.id)
      const other = await w.tokenOf(chidiSale)
      const res = await w.app.request(`/pay/${other}/done?reference=${reference}`)
      expect(res.status).toBe(404)
    }))
})

describe('limits and logs', () => {
  it('30 views a minute per address, then 429 before any read', async () => {
    const limiter = createRateLimiter(true)
    for (let i = 0; i < 30; i += 1) limiter.hit('pay:ip:unknown', 30)
    const res = await bare(limiter).request(`/pay/${'A'.repeat(22)}`)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('60')
    expectGuardHeaders(res)
    expect(await res.text()).toContain(W.tooMany)
  })

  it('a bad shape is a 404 that costs no counter and no read', async () => {
    const limiter = createRateLimiter(true)
    const app = bare(limiter)
    expect((await app.request('/pay/not-a-token')).status).toBe(404)
    expect((await app.request(`/pay/${'A'.repeat(22)}/x/y`)).status).toBe(404)
    expect((await app.request(`/pay/${'A'.repeat(22)}`, { method: 'PUT' })).status).toBe(404)
    expect(limiter.size).toBe(0)
  })

  it(
    '10 payment attempts an hour per link, then 429',
    () =>
      withRollback(async (tx) => {
        const limiter = createRateLimiter(true)
        const w = await payWorld(tx, { limiter })
        const token = await w.tokenOf()
        for (let i = 0; i < 10; i += 1) expect((await w.post(token, '1')).status).toBe(422)
        const res = await w.post(token, '1')
        expect(res.status).toBe(429)
      }),
    120_000,
  )

  it(
    '60 views an hour per link, then 429',
    () =>
      withRollback(async (tx) => {
        const limiter = createRateLimiter(true)
        const w = await payWorld(tx, { limiter })
        const token = await w.tokenOf()
        // The link's own counter (by the token's hash), filled as 60 views from many addresses.
        const key = `pay:view:${hashPayToken(token).toString('base64url')}`
        for (let i = 0; i < 60; i += 1) limiter.hit(key, 60, 3_600_000)
        const res = await w.app.request(`/pay/${token}`)
        expect(res.status).toBe(429)
        expect(await res.text()).not.toContain('Victoria')
      }),
    120_000,
  )

  it('the token never reaches a log line', () => {
    const t = 'abcDEF0123456789abcdef'
    expect(loggedPath(`/pay/${t}`)).toBe('/pay/<redacted>')
    expect(loggedPath(`/pay/${t}/done`)).toBe('/pay/<redacted>/done')
  })

  it('the fake checkout page is mounted only with the fake transport', async () => {
    const http = createApp({
      db: throwingDb() as Parameters<typeof createApp>[0]['db'],
      auth: {} as Auth,
      mailer: createMemoryTransport(),
      storage: createMemoryStorage(),
      paystack: scriptedGateway(),
    })
    const off = await http.request(
      '/api/fake-paystack/checkout/vnt-01940000-0000-7000-8000-000000000000',
    )
    expect(off.status).toBe(404)
    expect(await off.text()).not.toContain('Test checkout')
  })
})

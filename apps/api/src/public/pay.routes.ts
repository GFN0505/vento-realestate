import { randomBytes } from 'node:crypto'
import {
  checkPayAmount,
  lagosTodayIso,
  maskedEmail,
  type PayOffer,
  payOffer,
  PAY_PAGE_WORDS as W,
} from '@vento/shared'
import { type Context, Hono } from 'hono'
import type { DbOrTx } from '@/db/client'
import { loadLogo } from '@/documents/pdf/brand'
import { paletteOf } from '@/documents/price-sheet-view'
import type { Mailer } from '@/email/mailer'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { logger } from '@/lib/logger'
import { addressKey, type RateLimiter } from '@/lib/rate-limit'
import { readLimited } from '@/lib/read-limited'
import { requestScope } from '@/lib/request-scope'
import { brandFor } from '@/modules/branding/brand-for'
import {
  type CheckoutDeps,
  type Finished,
  finishCheckout,
  startCheckout,
} from '@/modules/finance/paystack/money/checkout'
import { deliverAll } from '@/modules/finance/paystack/money/events'
import {
  hashPayToken,
  type LinkFacts,
  linkFactsByToken,
  linkOpens,
  PAY_TOKEN_SHAPE,
  takesCardNow,
} from '@/modules/finance/paystack/money/pay-links'
import { moneyAndSchedule } from '@/modules/payments/money-read'
import { paymentInstructions } from '@/modules/payments/payment-instructions'
import { dataUriLogo } from '@/modules/sales/price-sheet-render'
import { organizationAvailability } from '@/platform/availability'
import type { FeatureStore } from '@/platform/feature-store'
import { loadOrganizationPlan } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import { foreignPost } from './application.routes'
import { renderNeutralPage } from './page-frame'
import { type PayFrame, renderPayPage, renderResultPage } from './pay-html'

// The card payment link's public pages (Finance slice 12 plan §4 "Public routes", §5; decisions
// 0044, 0090, 0091): `GET /pay/<token>` (the page), `POST /pay/<token>` (the amount: a checkout,
// then Paystack) and `GET /pay/<token>/done?reference=` (Paystack's callback). Not oRPC, mounted
// before Better Auth: no session read, no cookie set. Order per request, as the price sheet's:
// the path's shape, the rate limits (a guessed token costs a counter, never a read), for a POST
// the Origin and the body cap, then one indexed read by the token's hash (the organization comes
// from that row, never from the request), then the live checks, then the render.
//
// Two checks, kept apart (decision 0091): whether the link opens at all (`linkOpens`), and
// whether it can take a card payment now (`takesCardNow`: the flag, the live connection, live
// mode where live keys are on, the buyer's email). In slice 12 both answer the same neutral 404;
// a later slice opens the page with the company's bank accounts where Paystack isn't there.
// The done page needs only the link and its own checkout: a payment that just finished the sale
// still shows its receipt, and money arriving is settled whatever the flag says.

const VIEWS_PER_IP = { max: 30, windowMs: 60_000 }
const VIEWS_PER_LINK = { max: 60, windowMs: 60 * 60_000 }
const POSTS_PER_LINK = { max: 10, windowMs: 60 * 60_000 }
const RETRY_AFTER = '60'
const BODY_LIMIT = 4 * 1024
const BODY_DEADLINE_MS = 10_000
const TITLE = 'Payment'
const REFERENCE = /^vnt-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type PayRouteDeps = {
  db: DbOrTx
  storage: Storage
  rateLimiter: RateLimiter
  features: FeatureStore
  transport: PaystackTransport
  mailer: Mailer
  /** `PAYSTACK_LIVE_KEYS=on`: read per request, as every Paystack path reads it. */
  liveKeys: () => boolean
  webOrigin: string
  checkoutHosts: readonly string[]
  /** Work after the answer (the receipt's PDF and email); tests collect it to await it. */
  afterResponse?: (work: () => Promise<void>) => void
  /** The done page's wait for Paystack; tests pass a short one. */
  finishBudgetMs?: number
}

type Env = { Variables: { nonce: string } }
type Ctx = Context<Env>

/** The headers every answer carries, 404 and 429 included. */
function guard(c: Ctx, nonce: string, hosts: readonly string[]): void {
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header('Cache-Control', 'no-store')
  // same-origin, not no-referrer: with no-referrer Chrome posts the form with `Origin: null`.
  c.header('Referrer-Policy', 'same-origin')
  c.header('X-Content-Type-Options', 'nosniff')
  // form-action covers the redirect after the POST too: our own origin and Paystack's checkout.
  const checkout = hosts.map((h) => `https://${h}`).join(' ')
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; img-src data:; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'self' ${checkout}; base-uri 'none'; frame-ancestors 'none'`,
  )
}

function neutral(c: Ctx, status: 403 | 404 | 408 | 413 | 429 | 503, message: string = W.gone) {
  if (status === 429) c.header('Retry-After', RETRY_AFTER)
  return c.html(renderNeutralPage(c.get('nonce'), message, undefined, TITLE), status)
}

/**
 * Seconds to wait, or 0. The link's counter is touched only once the address is within its
 * limit, so random tokens from one address can't fill the limiter's map.
 */
function limited(limiter: RateLimiter, token: string, post: boolean): number {
  const ip = addressKey(requestScope().ip)
  const wait = limiter.hit(`pay:ip:${ip}`, VIEWS_PER_IP.max, VIEWS_PER_IP.windowMs)
  if (wait > 0) return wait
  // The token's hash, never the token, names the counter.
  const key = hashPayToken(token).toString('base64url')
  if (post) return limiter.hit(`pay:post:${key}`, POSTS_PER_LINK.max, POSTS_PER_LINK.windowMs)
  return limiter.hit(`pay:view:${key}`, VIEWS_PER_LINK.max, VIEWS_PER_LINK.windowMs)
}

type Open = LinkFacts & { linkId: string; email: string }

export function payRoutes(deps: PayRouteDeps): Hono<Env> {
  const app = new Hono<Env>()
  const later =
    deps.afterResponse ??
    ((work) => {
      void work().catch((error: unknown) =>
        logger.error('pay page follow-up failed', {
          error: error instanceof Error ? error.name : 'unknown',
        }),
      )
    })
  const checkoutDeps = (): CheckoutDeps => ({
    db: deps.db,
    transport: deps.transport,
    liveKeys: deps.liveKeys(),
    webOrigin: deps.webOrigin,
    checkoutHosts: deps.checkoutHosts,
  })

  /** Does the link open, and can it take a card now? The link when both hold; null otherwise. */
  async function payable(token: string): Promise<Open | null> {
    const f = await linkFactsByToken(deps.db, token)
    if (!f?.linkId) return null
    // 1. Does this link open at all?
    if (!linkOpens(f)) return null
    // 2. Can it take a card payment now? (Slice 12: the same neutral 404 when it can't.)
    const plan = await loadOrganizationPlan(deps.db, f.organizationId)
    const features = organizationAvailability(
      await deps.features.get(),
      { organizationId: f.organizationId, ...plan },
      new Date(),
    )
    if (!takesCardNow(f, { features, liveKeys: deps.liveKeys() }) || !f.email) return null
    return { ...f, linkId: f.linkId, email: f.email }
  }

  async function frameOf(c: Ctx, f: LinkFacts): Promise<PayFrame & { saleLine: string }> {
    const brand = await brandFor(deps.db, f.organizationId, f.entityId)
    const logo = await loadLogo(deps.db, deps.storage, f.organizationId, brand.logoFileId)
    return {
      nonce: c.get('nonce'),
      palette: paletteOf(brand.colours),
      company: f.companyName,
      tagline: brand.tagline,
      logo: dataUriLogo(logo),
      saleLine: `${f.number} · Unit ${f.unitNumber} · ${f.projectName}`,
    }
  }

  async function offerOf(f: LinkFacts): Promise<PayOffer> {
    const today = lagosTodayIso()
    const read = await moneyAndSchedule(deps.db, f.organizationId, f.subscriptionId, today)
    if (!read) return { kind: 'nothing_due' }
    const rows = read.lines.map((l) => ({
      dueOn: l.dueOn,
      amount: l.amount,
      paid: l.paid,
      voided: l.status === 'void',
    }))
    return payOffer(rows, read.money.balance, today)
  }

  async function page(
    c: Ctx,
    token: string,
    f: Open,
    offer: Extract<PayOffer, { kind: 'payable' }>,
    typed: { value: string; error: string } | null,
    status: 200 | 422,
  ) {
    const frame = await frameOf(c, f)
    const p = await paymentInstructions(
      deps.db,
      { organizationId: f.organizationId },
      { entityId: f.entityId, currency: 'NGN', number: f.number },
    )
    const lead =
      offer.lead.kind === 'due_now'
        ? W.dueNow(offer.prefill)
        : W.nextDue(offer.lead.dueOn, offer.prefill)
    return c.html(
      renderPayPage({
        ...frame,
        lead,
        value: typed?.value ?? offer.prefill,
        buttonAmount: offer.prefill,
        max: offer.max,
        error: typed?.error ?? null,
        action: `/pay/${token}`,
        // The company's bank accounts only: a buyer's own account is named after them.
        banks: p.accounts.filter((a) => a.kind !== 'virtual'),
        narration: p.narration,
      }),
      status,
    )
  }

  async function nothingDue(c: Ctx, f: LinkFacts) {
    const frame = await frameOf(c, f)
    return c.html(
      renderResultPage({
        ...frame,
        title: W.title(f.companyName),
        message: W.nothingDue(f.number),
        retry: null,
      }),
      200,
    )
  }

  // Shape, then limits, before any read; for a POST, the Origin.
  app.use('/pay/*', async (c, next) => {
    const nonce = randomBytes(16).toString('base64')
    c.set('nonce', nonce)
    guard(c, nonce, deps.checkoutHosts)
    const [, , token = '', part, ...extra] = c.req.path.split('/')
    const known = extra.length === 0 && (part === undefined || part === 'done')
    const get = c.req.method === 'GET' || c.req.method === 'HEAD'
    const post = c.req.method === 'POST' && part === undefined
    if (!known || !(get || post) || !PAY_TOKEN_SHAPE.test(token)) return neutral(c, 404)
    if (limited(deps.rateLimiter, token, post) > 0) return neutral(c, 429, W.tooMany)
    if (post) {
      const headers = {
        origin: c.req.header('origin'),
        secFetchSite: c.req.header('sec-fetch-site'),
      }
      if (foreignPost(headers, deps.webOrigin)) return neutral(c, 403, W.failed)
    }
    await next()
  })

  app.get('/pay/:token', async (c) => {
    const token = c.req.param('token')
    const f = await payable(token)
    if (!f) return neutral(c, 404)
    const offer = await offerOf(f)
    if (offer.kind === 'nothing_due') return nothingDue(c, f)
    return page(c, token, f, offer, null, 200)
  })

  app.post('/pay/:token', async (c) => {
    const token = c.req.param('token')
    const body = await readLimited(c.req.raw, BODY_LIMIT, BODY_DEADLINE_MS)
    if (!body.ok) return neutral(c, body.reason === 'too_big' ? 413 : 408, W.failed)
    const f = await payable(token)
    if (!f) return neutral(c, 404)
    const offer = await offerOf(f)
    if (offer.kind === 'nothing_due') return nothingDue(c, f)
    const typed = new URLSearchParams(new TextDecoder().decode(body.bytes)).get('amount') ?? ''
    const checked = checkPayAmount(typed, offer.max)
    if (!checked.ok) {
      return page(c, token, f, offer, { value: typed.slice(0, 20), error: checked.message }, 422)
    }
    const started = await startCheckout(checkoutDeps(), f, token, checked.amount)
    if (started.kind === 'redirect') return c.redirect(started.url, 303)
    const frame = await frameOf(c, f)
    return c.html(
      renderResultPage({
        ...frame,
        title: W.notCompletedTitle,
        message: W.startFailed,
        retry: `/pay/${token}`,
      }),
      502,
    )
  })

  app.get('/pay/:token/done', async (c) => {
    const token = c.req.param('token')
    const reference = c.req.query('reference') ?? c.req.query('trxref') ?? ''
    if (!REFERENCE.test(reference)) return neutral(c, 404)
    const f = await linkFactsByToken(deps.db, token)
    if (!f?.linkId) return neutral(c, 404)
    const link = { ...f, linkId: f.linkId }
    const done: Finished = await finishCheckout(
      { ...checkoutDeps(), db: deps.db },
      link,
      reference,
      deps.finishBudgetMs,
    )
    if (done.kind === 'unknown') return neutral(c, 404)
    if (done.kind === 'received' && done.deliver.length > 0) {
      const ids = done.deliver
      later(() =>
        deliverAll(
          { db: deps.db, mailer: deps.mailer, storage: deps.storage },
          f.organizationId,
          ids,
        ),
      )
    }
    const frame = await frameOf(c, f)
    return c.html(renderResultPage({ ...frame, ...resultWords(done, f, token) }), 200)
  })

  app.onError((error, c) => {
    logger.error('public pay page failed', {
      requestId: requestScope().requestId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return neutral(c, 503, W.failed)
  })

  return app
}

function resultWords(
  done: Exclude<Finished, { kind: 'unknown' }>,
  f: LinkFacts,
  token: string,
): { title: string; message: string; retry: string | null } {
  switch (done.kind) {
    case 'received': {
      const [first] = done.receipts
      const message =
        first && f.email
          ? W.received(done.amount, done.receipts.join(', '), maskedEmail(f.email))
          : W.receivedHeld(done.amount)
      return { title: W.receivedTitle, message, retry: null }
    }
    case 'confirming':
      return { title: W.confirmingTitle, message: W.confirming, retry: null }
    case 'not_completed':
      return { title: W.notCompletedTitle, message: W.notCompleted, retry: `/pay/${token}` }
  }
}

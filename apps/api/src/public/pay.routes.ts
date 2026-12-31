import { randomBytes } from 'node:crypto'
import {
  checkPayAmount,
  groupedAmount,
  lagosTodayIso,
  maskedEmail,
  moneyText,
  type PayOffer,
  payOffer,
  readPayAmount,
  PAY_PAGE_WORDS as W,
} from '@vento/shared'
import { type Context, Hono } from 'hono'
import type { DbOrTx } from '@/db/client'
import { loadLogo, logoSize } from '@/documents/pdf/brand'
import { contactOf, footerOf, paletteOf } from '@/documents/price-sheet-view'
import type { Mailer } from '@/email/mailer'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { logger } from '@/lib/logger'
import { addressKey, type RateLimiter } from '@/lib/rate-limit'
import { readLimited } from '@/lib/read-limited'
import { requestScope } from '@/lib/request-scope'
import { brandFor } from '@/modules/branding/brand-for'
import {
  type CheckoutDeps,
  checkoutAmountOf,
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
import { organizationAvailability } from '@/platform/availability'
import type { FeatureStore } from '@/platform/feature-store'
import { loadOrganizationPlan } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import { foreignPost } from './application.routes'
import { renderNeutralPage } from './page-frame'
import { type PayFrame, type ResultLink, renderPayPage, renderResultPage } from './pay-html'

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
// still shows its receipt, and money arriving is settled whatever the flag says. Its faults and
// limits have their own words ("don't pay again", Check again): the buyer may have just paid.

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
    `default-src 'none'; img-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'self' ${checkout}; base-uri 'none'; frame-ancestors 'none'`,
  )
}

type NeutralStatus = 403 | 404 | 408 | 413 | 429 | 503

/** Where a 429 or 503 sends the buyer back to: the same page by GET (a POST goes to the page). */
function againHref(c: Ctx): string {
  const url = new URL(c.req.url)
  const path = c.req.method === 'POST' ? url.pathname : `${url.pathname}${url.search}`
  return path
}

function neutral(c: Ctx, status: NeutralStatus, message: string = W.gone) {
  if (status === 429) c.header('Retry-After', RETRY_AFTER)
  const done = c.req.path.endsWith('/done')
  // The callback's faults: the buyer may have paid, so never "try again" at paying.
  if (done && (status === 429 || status === 503)) {
    const link = { href: againHref(c), label: W.checkAgain }
    return c.html(renderNeutralPage(c.get('nonce'), W.checkFailed, link, TITLE, DARK), status)
  }
  const link =
    status === 429 || status === 503 ? { href: againHref(c), label: W.tryAgain } : undefined
  return c.html(renderNeutralPage(c.get('nonce'), message, link, TITLE, DARK), status)
}

const DARK = { dark: true }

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
type Payable = Extract<PayOffer, { kind: 'payable' }>
type Owed = Exclude<PayOffer, { kind: 'nothing_due' }>

/** What the field and button start at, as the page draws them. */
type Field = { value: string; buttonAmount: string | null; error: string | null }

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
  const deliver = (organizationId: string, ids: string[]) =>
    later(() =>
      deliverAll({ db: deps.db, mailer: deps.mailer, storage: deps.storage }, organizationId, ids),
    )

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

  async function frameOf(
    c: Ctx,
    token: string,
    f: LinkFacts,
  ): Promise<PayFrame & { saleLine: string }> {
    const brand = await brandFor(deps.db, f.organizationId, f.entityId)
    const size = await logoSize(deps.db, f.organizationId, brand.logoFileId)
    return {
      nonce: c.get('nonce'),
      palette: paletteOf(brand.colours),
      company: f.companyName,
      tagline: brand.tagline,
      // Its own route (as /p/<token>/logo), so the browser caches it instead of every page
      // carrying it inline.
      logo: size ? { src: `/pay/${token}/logo`, ...size } : null,
      contact: contactOf(brand.contact),
      footer: footerOf({ name: f.companyName, rcNumber: f.companyRc }),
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
    offer: Owed,
    field: Field | null,
    status: 200 | 422,
  ) {
    const frame = await frameOf(c, token, f)
    const p = await paymentInstructions(
      deps.db,
      { organizationId: f.organizationId },
      { entityId: f.entityId, currency: 'NGN', number: f.number },
    )
    const card =
      offer.kind === 'payable' && field
        ? {
            leadLabel: offer.lead.kind === 'due_now' ? W.dueNow : W.nextDue(offer.lead.dueOn),
            leadAmount: moneyText(offer.prefill, 'NGN'),
            form: { ...field, min: offer.min, max: offer.max, action: `/pay/${token}` },
          }
        : {
            leadLabel: W.dueNow,
            leadAmount: moneyText(offer.kind === 'payable' ? offer.prefill : offer.balance, 'NGN'),
            form: null,
            cardNote: offer.kind === 'transfer_only' ? W.transferOnly(offer.balance) : undefined,
          }
    return c.html(
      renderPayPage({
        ...frame,
        ...card,
        // The company's bank accounts only: a buyer's own account is named after them.
        banks: p.accounts.filter((a) => a.kind !== 'virtual'),
        narration: f.number,
      }),
      status,
    )
  }

  async function nothingDue(c: Ctx, token: string, f: LinkFacts) {
    const frame = await frameOf(c, token, f)
    const view = { ...frame, title: W.title(f.companyName), message: W.nothingDue(f.number) }
    return c.html(renderResultPage({ ...view, amount: null, links: [] }), 200)
  }

  /** Try again keeps the amount of the checkout it came back from, within today's limits. */
  async function startingField(c: Ctx, f: Open, offer: Payable): Promise<Field> {
    const from = c.req.query('from') ?? ''
    const earlier = REFERENCE.test(from) ? await checkoutAmountOf(deps.db, f, from) : null
    const usable =
      earlier && checkPayAmount(earlier, offer.max, offer.min).ok ? earlier : offer.prefill
    return { value: groupedAmount(usable), buttonAmount: usable, error: null }
  }

  // Shape, then limits, before any read; for a POST, the Origin.
  app.use('/pay/*', async (c, next) => {
    const nonce = randomBytes(16).toString('base64')
    c.set('nonce', nonce)
    guard(c, nonce, deps.checkoutHosts)
    const [, , token = '', part, ...extra] = c.req.path.split('/')
    const known = extra.length === 0 && (part === undefined || part === 'done' || part === 'logo')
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
    if (offer.kind === 'nothing_due') return nothingDue(c, token, f)
    if (offer.kind === 'transfer_only') return page(c, token, f, offer, null, 200)
    return page(c, token, f, offer, await startingField(c, f, offer), 200)
  })

  app.get('/pay/:token/logo', async (c) => {
    const f = await linkFactsByToken(deps.db, c.req.param('token'))
    const brand = f?.linkId ? await brandFor(deps.db, f.organizationId, f.entityId) : null
    const logo =
      f && brand ? await loadLogo(deps.db, deps.storage, f.organizationId, brand.logoFileId) : null
    if (!logo) return neutral(c, 404)
    // The logo only: it names the company, never the buyer, so a browser may keep it a day.
    c.header('Cache-Control', 'private, max-age=86400')
    c.header('Content-Type', logo.contentType)
    return c.body(new Uint8Array(logo.bytes), 200)
  })

  app.post('/pay/:token', async (c) => {
    const token = c.req.param('token')
    const body = await readLimited(c.req.raw, BODY_LIMIT, BODY_DEADLINE_MS)
    if (!body.ok) return neutral(c, body.reason === 'too_big' ? 413 : 408, W.failed)
    const f = await payable(token)
    if (!f) return neutral(c, 404)
    const offer = await offerOf(f)
    if (offer.kind === 'nothing_due') return nothingDue(c, token, f)
    if (offer.kind === 'transfer_only') return page(c, token, f, offer, null, 422)
    const typed = new URLSearchParams(new TextDecoder().decode(body.bytes)).get('amount') ?? ''
    const checked = checkPayAmount(typed, offer.max, offer.min)
    if (!checked.ok) {
      // The button shows what was typed when it reads, else plain "Pay".
      const field = {
        value: typed.slice(0, 24),
        buttonAmount: readPayAmount(typed),
        error: checked.message,
      }
      return page(c, token, f, offer, field, 422)
    }
    const started = await startCheckout(checkoutDeps(), f, token, checked.amount)
    if (started.kind === 'redirect') return c.redirect(started.url, 303)
    const frame = await frameOf(c, token, f)
    return c.html(
      renderResultPage({
        ...frame,
        title: W.notCompletedTitle,
        message: W.startFailed,
        amount: null,
        links: [{ href: `/pay/${token}`, label: W.tryAgain }],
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
      (ids) => deliver(f.organizationId, ids),
    )
    if (done.kind === 'unknown') return neutral(c, 404)
    if (done.kind === 'received' && done.deliver.length > 0) deliver(f.organizationId, done.deliver)
    const frame = await frameOf(c, token, f)
    const words = resultWords(done, f, { token, reference })
    return c.html(renderResultPage({ ...frame, ...words }), 200)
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

type Words = { title: string; message: string; amount: string | null; links: ResultLink[] }

function resultWords(
  done: Exclude<Finished, { kind: 'unknown' }>,
  f: LinkFacts,
  at: { token: string; reference: string },
): Words {
  const checkAgain = {
    href: `/pay/${at.token}/done?reference=${at.reference}`,
    label: W.checkAgain,
  }
  switch (done.kind) {
    case 'received': {
      const amount = moneyText(done.amount, 'NGN')
      const title = W.receivedTitle
      if (done.held === 'sale_closed') {
        return { title, amount, message: W.receivedClosed(f.companyName, at.reference), links: [] }
      }
      if (done.held || done.receipts.length === 0 || !f.email) {
        return { title, amount, message: W.receivedHeld(f.companyName, at.reference), links: [] }
      }
      return { title, amount, message: W.received(done.receipts, maskedEmail(f.email)), links: [] }
    }
    case 'confirming':
      return { title: W.confirmingTitle, message: W.confirming, amount: null, links: [checkAgain] }
    case 'unconfirmed':
      return {
        title: W.unconfirmedTitle,
        message: W.unconfirmed(f.companyName, at.reference),
        amount: null,
        links: [],
      }
    case 'not_completed':
      return {
        title: W.notCompletedTitle,
        message: W.notCompleted,
        amount: null,
        links: [{ href: `/pay/${at.token}?from=${at.reference}`, label: W.tryAgain }],
      }
  }
}

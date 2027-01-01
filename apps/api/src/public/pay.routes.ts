import { randomBytes } from 'node:crypto'
import {
  amountToSend,
  amountToSendLead,
  CURRENCY_SYMBOLS,
  checkPayAmount,
  checkSentForm,
  Decimal,
  groupedAmount,
  lagosTodayIso,
  maskedEmail,
  moneyText,
  NOTICE_REFERENCE_FIELD_MAX,
  type PayOffer,
  payOffer,
  readPayAmount,
  type SentField,
  sentOnBounds,
  TRANSFER_NOTICE_WORDS as T,
  PAY_PAGE_WORDS as W,
} from '@vento/shared'
import { type Context, Hono } from 'hono'
import type { DbOrTx } from '@/db/client'
import { loadLogo, logoSize } from '@/documents/pdf/brand'
import { contactOf, footerOf, paletteOf } from '@/documents/price-sheet-view'
import { type Mailer, sendAll } from '@/email/mailer'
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
  type Started,
  startCheckout,
} from '@/modules/finance/paystack/money/checkout'
import { deliverAll } from '@/modules/finance/paystack/money/events'
import {
  hashPayToken,
  type LinkFacts,
  linkFactsByToken,
  linkOpens,
  PAY_TOKEN_SHAPE,
  payPageOn,
  takesCardNow,
} from '@/modules/finance/paystack/money/pay-links'
import {
  type FeatureCheck,
  printableVirtualAccount,
} from '@/modules/finance/paystack/virtual-accounts/printable'
import { moneyAndSchedule } from '@/modules/payments/money-read'
import { shownBankAccounts } from '@/modules/payments/payment-instructions'
import { allocatable } from '@/modules/payments/receipt-parts'
import { keepShownAccounts } from '@/modules/payments/shown-accounts'
import { transferToCheckEmails } from '@/modules/payments/transfer-notices/emails'
import { seenSet } from '@/modules/payments/transfer-notices/seen'
import { tellTransferSent, waitingNotices } from '@/modules/payments/transfer-notices/tell'
import { organizationAvailability } from '@/platform/availability'
import type { FeatureStore } from '@/platform/feature-store'
import { loadOrganizationPlan } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import { foreignPost } from './application.routes'
import { renderNeutralPage } from './page-frame'
import { renderBankFirstPage } from './pay-bank-html'
import {
  type PayForm,
  type PayFrame,
  type ResultLink,
  renderPayPage,
  renderResultPage,
} from './pay-html'
import type { SentView } from './pay-sent-html'

// The card payment link's public pages (Finance slice 12 plan §4 "Public routes", §5; decisions
// 0044, 0090, 0091): `GET /pay/<token>` (the page), `POST /pay/<token>` (the amount: a checkout,
// then Paystack) and `GET /pay/<token>/done?reference=` (Paystack's callback). Not oRPC, mounted
// before Better Auth: no session read, no cookie set. Order per request, as the price sheet's:
// the path's shape, the rate limits (a guessed token costs a counter, never a read), for a POST
// the Origin and the body cap, then one indexed read by the token's hash (the organization comes
// from that row, never from the request), then the live checks, then the render.
//
// Two checks, kept apart (decision 0091): whether the link opens at all (`linkOpens`: a sale
// still taking money, its company not archived), and whether it can take a card payment now
// (`takesCardNow`: naira, the flag, the live connection, live mode where live keys are on, the
// buyer's email). With `finance.payment_page` (three ways to get paid B2) the page opens whenever
// the link does, with the company's bank account first and the card among *Other ways to pay*;
// each set of bank details shown is kept (`keepShownAccounts`). Without the flag, as slice 12:
// the card page, and the same neutral 404 when a card can't be taken. Starting a card payment
// that gets no answer in 8 seconds, or an error, sends the buyer back to the page by GET with
// `?down=1` (plan §8.9): the bank account, a warning not to pay twice and Try card again; the
// checkout stays open for the sweep. The done page needs only the link and its own checkout: a payment
// that just finished the sale still shows its receipt, and money arriving is settled whatever the
// flag says. Its faults and limits have their own words ("don't pay again", Check again).

const VIEWS_PER_IP = { max: 30, windowMs: 60_000 }
const VIEWS_PER_LINK = { max: 60, windowMs: 60 * 60_000 }
const POSTS_PER_LINK = { max: 10, windowMs: 60 * 60_000 }
/**
 * "I've sent it": 10 presses an hour per link (plan §4), counted apart from Pay; the database
 * holds the same cap on the notices made (tell.ts), which every API instance shares.
 */
const SENT_PER_LINK = { max: 10, windowMs: 60 * 60_000 }
/** Its 429 says an hour, as the cap is. */
const SENT_RETRY_AFTER = '3600'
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
  /** How long Pay waits for Paystack to start a checkout (plan §8.9); tests pass a short one. */
  startBudgetMs?: number
}

/** Starting a checkout gets 8 seconds, as each call to Paystack does (plan §8.9). */
const START_BUDGET_MS = 8_000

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

/**
 * Where a 429 or 503 sends the buyer back to: the same page by GET. A POST goes to the page
 * itself (`/pay/<token>`, also from "I've sent it"'s `/sent`, which has no GET page).
 */
function againHref(c: Ctx): string {
  const url = new URL(c.req.url)
  if (c.req.method !== 'POST') return `${url.pathname}${url.search}`
  return url.pathname.replace(/\/sent$/, '')
}

function neutral(
  c: Ctx,
  status: NeutralStatus,
  message: string = W.gone,
  retryAfter: string = RETRY_AFTER,
) {
  if (status === 429) c.header('Retry-After', retryAfter)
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
function limited(limiter: RateLimiter, token: string, kind: 'view' | 'pay' | 'sent'): number {
  const ip = addressKey(requestScope().ip)
  const wait = limiter.hit(`pay:ip:${ip}`, VIEWS_PER_IP.max, VIEWS_PER_IP.windowMs)
  if (wait > 0) return wait
  // The token's hash, never the token, names the counter.
  const key = hashPayToken(token).toString('base64url')
  if (kind === 'pay') {
    return limiter.hit(`pay:post:${key}`, POSTS_PER_LINK.max, POSTS_PER_LINK.windowMs)
  }
  if (kind === 'sent') {
    return limiter.hit(`pay:sent:${key}`, SENT_PER_LINK.max, SENT_PER_LINK.windowMs)
  }
  return limiter.hit(`pay:view:${key}`, VIEWS_PER_LINK.max, VIEWS_PER_LINK.windowMs)
}

type Open = LinkFacts & { linkId: string }
type Card = Open & { email: string }
/** A link that opens: its facts, whether the page is bank first (B2), and the card when it can. */
type Opened = { f: Open; page: boolean; card: Card | null; features: FeatureCheck }
type Payable = Extract<PayOffer, { kind: 'payable' }>
/**
 * What the page offers a card, and the one amount to send (`amountToSend`) in the sale's
 * currency with its label: the card's naira minimum never touches the bank figure.
 */
type Offer = { offer: PayOffer; toSend: string; leadLabel: string }

/** What the field and button start at, as the page draws them. */
type Field = { value: string; buttonAmount: string | null; error: string | null }

type SentTyped = { amount: string; sentOn: string; bankReference: string }
/** "I've sent it" refused: what was typed, and the field's words or the cap of 5. */
type SentState = {
  typed?: SentTyped
  error?: { field: SentField; message: string }
  full?: boolean
}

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

  /** Does the link open, and can it take a card now? Null for the neutral 404. */
  async function opened(token: string): Promise<Opened | null> {
    const f = await linkFactsByToken(deps.db, token)
    // 1. Does this link open at all?
    if (!f?.linkId || !linkOpens(f)) return null
    const plan = await loadOrganizationPlan(deps.db, f.organizationId)
    const features = organizationAvailability(
      await deps.features.get(),
      { organizationId: f.organizationId, ...plan },
      new Date(),
    )
    // 2. Can it take a card payment now? Without the payment page, nothing else opens it.
    const open = { ...f, linkId: f.linkId }
    const card =
      takesCardNow(f, { features, liveKeys: deps.liveKeys() }) && f.email
        ? { ...open, email: f.email }
        : null
    const page = payPageOn(features)
    if (!card && !page) return null
    return { f: open, page, card, features }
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

  async function offerOf(f: LinkFacts): Promise<Offer> {
    const today = lagosTodayIso()
    const read = await moneyAndSchedule(deps.db, f.organizationId, f.subscriptionId, today)
    if (!read) return { offer: { kind: 'nothing_due' }, toSend: '0.00', leadLabel: W.dueNow }
    const rows = read.lines.map((l) => ({
      dueOn: l.dueOn,
      amount: l.amount,
      paid: l.paid,
      voided: l.status === 'void',
    }))
    const offer = payOffer(rows, read.money.balance, today)
    // The documents' figure (B1), never more than the balance; with no row left open, the balance.
    const owed = allocatable(read.lines)
    const due = amountToSend(owed, today) ?? read.money.balance
    const toSend = Decimal.min(due, read.money.balance).toFixed(2)
    const lead = amountToSendLead(owed, today)
    const leadLabel = lead.kind === 'next_due' ? W.nextDue(lead.dueOn) : W.dueNow
    return { offer, toSend, leadLabel }
  }

  /** Slice 12's card page (the payment page off): the card form, the bank accounts after it. */
  async function page(
    c: Ctx,
    token: string,
    f: Open,
    offer: Exclude<PayOffer, { kind: 'nothing_due' }>,
    field: Field | null,
    status: 200 | 422,
  ) {
    const frame = await frameOf(c, token, f)
    // The company's bank accounts only: a buyer's own account is named after them.
    const banks = await shownBankAccounts(deps.db, f.organizationId, {
      entityId: f.entityId,
      currency: 'NGN',
    })
    const card =
      offer.kind === 'payable' && field
        ? {
            leadLabel: offer.lead.kind === 'due_now' ? W.dueNow : W.nextDue(offer.lead.dueOn),
            leadAmount: moneyText(offer.prefill, 'NGN'),
            form: formOf(token, offer, field),
          }
        : {
            leadLabel: W.dueNow,
            leadAmount: moneyText(offer.kind === 'payable' ? offer.prefill : offer.balance, 'NGN'),
            form: null,
            cardNote: offer.kind === 'transfer_only' ? W.transferOnly(offer.balance) : undefined,
          }
    return c.html(renderPayPage({ ...frame, ...card, banks, narration: f.number }), status)
  }

  function formOf(token: string, offer: Payable, field: Field): PayForm {
    return { ...field, min: offer.min, max: offer.max, action: `/pay/${token}` }
  }

  /**
   * The payment page, bank first (B2): the company's accounts in the sale's currency, kept as
   * shown (not on HEAD: nobody saw them), then the card under *Other ways to pay*. `down`:
   * Paystack didn't answer, so no card form, and the words say not to pay twice.
   */
  async function bankFirst(
    c: Ctx,
    token: string,
    o: Opened,
    { offer, toSend, leadLabel }: Offer,
    field: Field | null,
    status: 200 | 422,
    down = false,
    sent: SentState = {},
  ) {
    const { f } = o
    const frame = await frameOf(c, token, f)
    const banks = await shownBankAccounts(deps.db, f.organizationId, f)
    const shown =
      c.req.method === 'HEAD' ? null : await keepShownAccounts(deps.db, f, f.currency, banks)
    // Whether the buyer has their own account, never its number (slice 12: it's named after them).
    const own = await printableVirtualAccount(
      deps.db,
      f.organizationId,
      { entityId: f.entityId, contactId: f.contactId, currency: f.currency },
      { features: o.features, liveKeys: deps.liveKeys() },
    )
    const card =
      o.card && offer.kind === 'payable' && !down
        ? formOf(token, offer, field ?? (await startingField(c, o.card, offer)))
        : null
    return c.html(
      renderBankFirstPage({
        ...frame,
        leadLabel,
        leadAmount: moneyText(toSend, f.currency),
        currency: f.currency,
        down:
          down && o.card
            ? {
                title: W.cardDownTitle,
                message: `${W.cardDown} ${W.cardDownBank}`,
                retry: `/pay/${token}`,
              }
            : null,
        bank:
          banks.length > 0
            ? {
                accounts: banks,
                reference: f.reference,
                amount: { text: moneyText(toSend, f.currency), exact: toSend },
              }
            : null,
        changed: shown?.changedAt
          ? W.detailsChanged(lagosTodayIso(shown.changedAt), f.companyName)
          : null,
        ownToo: own !== null,
        card,
        sent:
          banks.length > 0 && shown ? await sentViewOf(c, token, f, toSend, sent, shown.id) : null,
        openOther: field?.error != null || REFERENCE.test(c.req.query('from') ?? ''),
      }),
      status,
    )
  }

  /** B3: the "I've sent it" form, the buyer's waiting notices, and the thank-you after a press. */
  async function sentViewOf(
    c: Ctx,
    token: string,
    f: Open,
    toSend: string,
    s: SentState,
    shownId: string,
  ): Promise<SentView> {
    const today = lagosTodayIso()
    const told = (await waitingNotices(deps.db, f)).map((n) =>
      T.told(moneyText(n.amount, f.currency), n.sentOn),
    )
    const thanked = c.req.query('sent') === '1' && !s.error && !s.full && told.length > 0
    return {
      action: `/pay/${token}/sent`,
      shownId,
      company: f.companyName,
      symbol: CURRENCY_SYMBOLS[f.currency],
      amount: s.typed?.amount ?? groupedAmount(toSend),
      currency: f.currency,
      sentOn: s.typed?.sentOn ?? today,
      bankReference: s.typed?.bankReference ?? '',
      ...sentOnBounds(today),
      error: s.error ?? null,
      thanks: thanked ? T.thanks(f.companyName) : null,
      told,
      full: s.full ? T.tooManyWaiting(f.companyName) : null,
    }
  }

  async function nothingDue(c: Ctx, token: string, f: LinkFacts) {
    const frame = await frameOf(c, token, f)
    const view = { ...frame, title: W.title(f.companyName), message: W.nothingDue(f.number) }
    return c.html(renderResultPage({ ...view, amount: null, links: [] }), 200)
  }

  /** Try again keeps the amount of the checkout it came back from, within today's limits. */
  async function startingField(c: Ctx, f: Card, offer: Payable): Promise<Field> {
    const from = c.req.query('from') ?? ''
    const earlier = REFERENCE.test(from) ? await checkoutAmountOf(deps.db, f, from) : null
    const usable =
      earlier && checkPayAmount(earlier, offer.max, offer.min).ok ? earlier : offer.prefill
    return { value: groupedAmount(usable), buttonAmount: usable, error: null }
  }

  /**
   * Starts the checkout within the budget. Past it, on a refusal or on a throw (ours or the
   * transport's) the page falls back; a start still running carries on, and its checkout stays
   * open for the sweep.
   */
  async function startWithin(card: Card, token: string, amount: string): Promise<Started> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<Started>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'failed' }), deps.startBudgetMs ?? START_BUDGET_MS)
    })
    const start = (async () => startCheckout(checkoutDeps(), card, token, amount))().catch(
      (error: unknown): Started => {
        logger.error('pay page checkout start failed', {
          error: error instanceof Error ? error.name : 'unknown',
        })
        return { kind: 'failed' }
      },
    )
    try {
      return await Promise.race([start, late])
    } finally {
      clearTimeout(timer)
    }
  }

  // Shape, then limits, before any read; for a POST, the Origin.
  app.use('/pay/*', async (c, next) => {
    const nonce = randomBytes(16).toString('base64')
    c.set('nonce', nonce)
    guard(c, nonce, deps.checkoutHosts)
    const [, , token = '', part, ...extra] = c.req.path.split('/')
    // GET /pay/<token>/sent only sends the buyer back to the page.
    const get =
      (c.req.method === 'GET' || c.req.method === 'HEAD') &&
      (part === undefined || part === 'done' || part === 'logo' || part === 'sent')
    // POST /pay/<token> (Pay) and /pay/<token>/sent (B3's "I've sent it").
    const post = c.req.method === 'POST' && (part === undefined || part === 'sent')
    if (extra.length > 0 || !(get || post) || !PAY_TOKEN_SHAPE.test(token)) return neutral(c, 404)
    const kind = !post ? 'view' : part === 'sent' ? 'sent' : 'pay'
    if (limited(deps.rateLimiter, token, kind) > 0) {
      return kind === 'sent'
        ? neutral(c, 429, T.tooManyPresses, SENT_RETRY_AFTER)
        : neutral(c, 429, W.tooMany)
    }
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
    const o = await opened(token)
    if (!o) return neutral(c, 404)
    const money = await offerOf(o.f)
    const { offer } = money
    if (offer.kind === 'nothing_due') return nothingDue(c, token, o.f)
    if (o.page) return bankFirst(c, token, o, money, null, 200, c.req.query('down') === '1')
    // The payment page off: slice 12's card page (a card can be taken, or it wouldn't open).
    if (!o.card) return neutral(c, 404)
    if (offer.kind === 'transfer_only') return page(c, token, o.f, offer, null, 200)
    return page(c, token, o.f, offer, await startingField(c, o.card, offer), 200)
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
    const o = await opened(token)
    if (!o) return neutral(c, 404)
    const money = await offerOf(o.f)
    const { offer } = money
    if (offer.kind === 'nothing_due') return nothingDue(c, token, o.f)
    // The card went (the flag, the connection) while the page was open: the bank account, as a
    // refused amount is (`opened` lets a link without a card through only with the page on).
    if (!o.card) return bankFirst(c, token, o, money, null, 422)
    if (offer.kind === 'transfer_only') {
      return o.page
        ? bankFirst(c, token, o, money, null, 422)
        : page(c, token, o.f, offer, null, 422)
    }
    const typed = new URLSearchParams(new TextDecoder().decode(body.bytes)).get('amount') ?? ''
    const checked = checkPayAmount(typed, offer.max, offer.min)
    if (!checked.ok) {
      // The button shows what was typed when it reads, else plain "Pay".
      const field = {
        value: typed.slice(0, 24),
        buttonAmount: readPayAmount(typed),
        error: checked.message,
      }
      return o.page
        ? bankFirst(c, token, o, money, field, 422)
        : page(c, token, o.f, offer, field, 422)
    }
    const started = o.page
      ? await startWithin(o.card, token, checked.amount)
      : await startCheckout(checkoutDeps(), o.card, token, checked.amount)
    if (started.kind === 'redirect') return c.redirect(started.url, 303)
    // Paystack didn't answer or refused (plan §8.9): back to the page by GET, bank account first,
    // so a refresh never posts again.
    if (o.page) return c.redirect(`/pay/${token}?down=1`, 303)
    const frame = await frameOf(c, token, o.f)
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

  // No page lives here: a refresh or a bookmark of the form's address goes back to the page.
  app.get('/pay/:token/sent', (c) => c.redirect(`/pay/${c.req.param('token')}`, 303))

  // B3 (plan §3 rules 5–6, §4): "I've sent it". Only with the payment page on; it never says
  // paid. A refusal draws the page again with the form open; a notice made or found sends the
  // buyer back by GET (?sent=1#sent-status), so a refresh never posts again and the thank-you is
  // in view. Finance is emailed after the answer, at most once per sale a Lagos day.
  // Security (review S7): the Origin check above lets a POST with no Origin through (old
  // browsers), which is safe only because nothing under /pay/* reads a session or a cookie.
  // Never add either here.
  app.post('/pay/:token/sent', async (c) => {
    const token = c.req.param('token')
    const body = await readLimited(c.req.raw, BODY_LIMIT, BODY_DEADLINE_MS)
    if (!body.ok) return neutral(c, body.reason === 'too_big' ? 413 : 408, W.failed)
    const o = await opened(token)
    if (!o?.page) return neutral(c, 404)
    const money = await offerOf(o.f)
    const { offer } = money
    if (offer.kind === 'nothing_due') return nothingDue(c, token, o.f)
    const form = new URLSearchParams(new TextDecoder().decode(body.bytes))
    const typed = {
      amount: (form.get('amount') ?? '').slice(0, 24),
      sentOn: (form.get('sentOn') ?? '').slice(0, 10),
      bankReference: (form.get('bankReference') ?? '').slice(0, NOTICE_REFERENCE_FIELD_MAX),
    }
    const today = lagosTodayIso()
    const max = offer.kind === 'payable' ? offer.max : offer.balance
    const checked = checkSentForm(typed, { today, max, currency: o.f.currency })
    if (!checked.ok) {
      const error = { field: checked.field, message: checked.message }
      return bankFirst(c, token, o, money, null, 422, false, { typed, error })
    }
    const banks = await shownBankAccounts(deps.db, o.f.organizationId, o.f)
    const shown = await seenSet(deps.db, o.f, form.get('shown') ?? '', o.f.currency, banks)
    // No account was ever shown on this link: the page says who sends the details.
    if (!shown) return bankFirst(c, token, o, money, null, 422)
    const seen = { ...shown, sentFrom: requestScope().ipMasked }
    const told = await tellTransferSent(deps.db, o.f, seen, checked, today)
    if (told.kind === 'too_often') return neutral(c, 429, T.tooManyPresses, SENT_RETRY_AFTER)
    if (told.kind === 'too_many')
      return bankFirst(c, token, o, money, null, 422, false, { typed, full: true })
    if (told.kind === 'made' && told.emailFinance) {
      const { organizationId } = o.f
      later(async () => {
        await sendAll(
          deps.mailer,
          await transferToCheckEmails(deps.db, organizationId, told.noticeId),
        )
      })
    }
    return c.redirect(`/pay/${token}?sent=1#sent-status`, 303)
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

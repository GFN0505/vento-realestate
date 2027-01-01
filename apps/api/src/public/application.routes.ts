import { randomBytes } from 'node:crypto'
import {
  APPLICATION_HONEYPOT,
  APPLICATION_WORDS,
  type ApplicationValues,
  CONTACT_ADDRESS_MAX,
  CONTACT_NAME_MAX,
  COUNTRIES,
  firstName,
  KYC_NOTE_MAX,
  APPLICATION_PAGE_WORDS as P,
} from '@vento/shared'
import { type Context, Hono } from 'hono'
import { loadLogo } from '@/documents/pdf/brand'
import { paletteOf } from '@/documents/price-sheet-view'
import { type Mailer, sendAll } from '@/email/mailer'
import { logger } from '@/lib/logger'
import { addressKey, type RateLimiter } from '@/lib/rate-limit'
import { readLimited } from '@/lib/read-limited'
import { requestScope } from '@/lib/request-scope'
import { createSemaphore, type Semaphore } from '@/lib/semaphore'
import { brandFor, type ResolvedBrand } from '@/modules/branding/brand-for'
import {
  countryOptions,
  type FormFacts,
  formFacts,
  type LinkLookup,
  type LinkRow,
  listedUnits,
  lookupApplicationLink,
  recentThanks,
  sofRequiredFor,
} from '@/modules/sales/applications/public-model'
import { countRefusal } from '@/modules/sales/applications/refusals'
import {
  checkSubmission,
  countsAsRefusal,
  submitApplication,
} from '@/modules/sales/applications/submit'
import { hashToken, TOKEN_SHAPE } from '@/modules/sales/price-sheet-links'
import { dataUriLogo } from '@/modules/sales/price-sheet-render'
import {
  type ContactRoute,
  type FormPageView,
  renderFormPage,
  renderGoneBody,
  renderThanksBody,
  renderThanksPage,
  type ThanksView,
} from './application-html'
import { type NeutralLink, renderNeutralPage } from './page-frame'
import type { PublicDeps, PublicEnv } from './price-sheet.routes'

// The public application form (decision 0046, plan §5): `/apply/<token>` and its `/prefill`,
// `/logo` and `/thanks`, served by the API before Better Auth, so no session is read and no
// cookie set. Order per request: the path's shape, the rate limits (a guessed token costs a
// counter, never a read), for a POST the Origin, one submit in flight per link and two per address,
// the submit slots, the body limit and its deadline, then one indexed read by the token's hash
// and the live checks. Every dead link reads the same ("used or has expired"); an unknown token
// names nobody. Views aren't audited. Bodies are never logged, and the token never reaches a log
// line (`loggedPath`).

// Per address, sized for carrier-grade NAT (many phones behind one address): the per-link limits
// are the main guard (security review). IPv6 counts by /64 (addressKey).
const VIEWS_PER_IP = { max: 120, windowMs: 60_000 }
const VIEWS_PER_TOKEN = { max: 120, windowMs: 60 * 60_000 }
const SUBMITS_PER_IP = { max: 30, windowMs: 60_000 }
const SUBMITS_PER_TOKEN = { max: 10, windowMs: 60 * 60_000 }
/** The logo is an image on the page, not a view; its own looser cap still bounds the reads. */
const LOGO_PER_IP = { max: 240, windowMs: 60_000 }
/** Two files of 10 MB and the fields, with room for multipart's framing (plan §5). */
export const APPLICATION_BODY_LIMIT = 21 * 1024 * 1024
/** Submits parsed at once per instance: each holds its files in memory (decision 0046). */
const SUBMIT_SLOTS = 4
/** A body still arriving after this is dropped (408): a slow sender can't hold a slot forever. */
export const BODY_DEADLINE_MS = 120_000
/** How long a no-JS browser's thank-you stays readable at /thanks after its POST. */
const RETRY_AFTER = '60'
const TITLE = 'Application'

const FILE_FIELDS = new Set(['idScanFile', 'cacFile'])

/** Kept on a re-render, each to its field's longest (a huge echo is never drawn back). */
const KEEP_MAX: Record<string, number> = {
  address: CONTACT_ADDRESS_MAX,
  employerAddress: CONTACT_ADDRESS_MAX,
  sourceOfFundsNote: KYC_NOTE_MAX,
  pepNote: KYC_NOTE_MAX,
}

export type ApplicationRouteDeps = PublicDeps & {
  mailer: Mailer
  /** The web app's origin: a POST from anywhere else is refused. */
  webOrigin: string
  /** Tests pass their own. */
  submitSlots?: Semaphore
  bodyDeadlineMs?: number
}

type Ctx = Context<PublicEnv>
type Part = 'page' | 'prefill' | 'logo' | 'thanks'

let honeypotHits = 0

/** The headers every answer carries, 404, 408, 413 and 429 included (0044's set, the form's CSP). */
function guard(c: Ctx, nonce: string): void {
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header('Cache-Control', 'no-store')
  // same-origin, not no-referrer: with no-referrer Chrome sends `Origin: null` on the no-JS form's
  // POST. The token-bearing address still never leaves the origin.
  c.header('Referrer-Policy', 'same-origin')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'self'; style-src 'nonce-${nonce}'; img-src 'self' blob: data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  )
}

const wantsJson = (c: Ctx) => (c.req.header('accept') ?? '').includes('application/json')

/**
 * A POST from another site. `Origin` must be the web app's; `null` (a privacy-minded browser, an
 * old referrer policy) is accepted only with `Sec-Fetch-Site: same-origin`; a browser that sends
 * neither header (old ones, Opera Mini) is let through, and any `Sec-Fetch-Site` other than
 * same-origin or none is refused.
 */
export function foreignPost(
  headers: { origin?: string; secFetchSite?: string },
  webOrigin: string,
): boolean {
  const site = headers.secFetchSite?.toLowerCase()
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return true
  const origin = headers.origin
  if (origin === undefined) return false
  if (origin === 'null') return site !== 'same-origin'
  return origin !== webOrigin
}

function limitedAnswer(c: Ctx) {
  c.header('Retry-After', RETRY_AFTER)
  if (wantsJson(c)) return c.json({ status: 'limited', message: P.tooMany }, 429)
  return c.html(renderNeutralPage(c.get('nonce'), P.rateLimited, undefined, TITLE), 429)
}

function neutral(c: Ctx, status: 403 | 404 | 408 | 500, message: string, link?: NeutralLink) {
  return c.html(renderNeutralPage(c.get('nonce'), message, link, TITLE), status)
}

/** The answer for a link that can't be used: JSON (with the page's own body) or the page. */
function gone(c: Ctx, lookup: LinkLookup, brand: ResolvedBrand | null = null) {
  const company = lookup.state === 'unknown' ? null : lookup.link.company
  const message = APPLICATION_WORDS.usedLink(company)
  const link = company && brand ? contactRoute(company, brand) : undefined
  if (wantsJson(c)) {
    return c.json(
      { status: 'gone', message, title: P.goneTitle, html: renderGoneBody(message, link) },
      404,
    )
  }
  return neutral(c, 404, message, link)
}

/** One way to reach the developer from a dead link (design §4): WhatsApp, else phone, else email. */
function contactRoute(company: string, brand: ResolvedBrand): NeutralLink | undefined {
  const k = brand.contact
  if (k?.whatsapp) {
    return {
      href: `https://wa.me/${k.whatsapp.replace(/\D/g, '')}`,
      label: `Message ${company} on WhatsApp`,
      external: true,
    }
  }
  if (k?.phone) return { href: `tel:${k.phone.replace(/[^+\d]/g, '')}`, label: `Call ${company}` }
  if (k?.email) return { href: `mailto:${k.email}`, label: `Email ${company}` }
  return undefined
}

/** The thank-you's contact bar: WhatsApp, then phone, then email (design §3). */
function contactRoutes(brand: ResolvedBrand): ContactRoute[] {
  const k = brand.contact
  const out: ContactRoute[] = []
  if (k?.whatsapp) {
    out.push({
      href: `https://wa.me/${k.whatsapp.replace(/\D/g, '')}`,
      label: 'WhatsApp',
      value: k.whatsapp,
    })
  }
  if (k?.phone) {
    out.push({ href: `tel:${k.phone.replace(/[^+\d]/g, '')}`, label: 'Phone', value: k.phone })
  }
  if (k?.email) out.push({ href: `mailto:${k.email}`, label: 'Email', value: k.email })
  return out
}

/**
 * Seconds to wait, or 0. The token's counter is touched only once the address is within its
 * limit, so random tokens from one address can't fill the limiter's map.
 */
function limited(limiter: RateLimiter, token: string, kind: 'view' | 'submit' | 'logo'): number {
  const ip = addressKey(requestScope().ip)
  if (kind === 'logo') return limiter.hit(`a:logo:${ip}`, LOGO_PER_IP.max, LOGO_PER_IP.windowMs)
  const [perIp, perToken] =
    kind === 'submit' ? [SUBMITS_PER_IP, SUBMITS_PER_TOKEN] : [VIEWS_PER_IP, VIEWS_PER_TOKEN]
  const wait = limiter.hit(`a:${kind}:ip:${ip}`, perIp.max, perIp.windowMs)
  if (wait > 0) return wait
  const key = hashToken(token).toString('base64url')
  return limiter.hit(`a:${kind}:token:${key}`, perToken.max, perToken.windowMs)
}

/** Submits in flight at once from one address: two, so phones sharing a carrier's address can both send. */
const IN_FLIGHT_PER_ADDRESS = 2

/**
 * One submit in flight per link and at most two per address: a slow upload from one phone can't
 * take every slot. Returns the release, or null when the link or the address is busy. The payment
 * page's "I've sent it" with a file (B3b) uses the same rule, on its own map.
 */
export function inFlight(
  busy: Map<string, number>,
  token: string,
  perAddress: boolean,
): (() => void) | null {
  const link = `t:${hashToken(token).toString('base64url')}`
  // Per address only when per-address limits are on (off in e2e, where everything is one address).
  const address = perAddress ? `ip:${addressKey(requestScope().ip)}` : null
  if (busy.has(link)) return null
  if (address && (busy.get(address) ?? 0) >= IN_FLIGHT_PER_ADDRESS) return null
  const keys = address ? [link, address] : [link]
  for (const k of keys) busy.set(k, (busy.get(k) ?? 0) + 1)
  return () => {
    for (const k of keys) {
      const left = (busy.get(k) ?? 1) - 1
      if (left > 0) busy.set(k, left)
      else busy.delete(k)
    }
  }
}

function pageView(
  c: Ctx,
  link: LinkRow,
  facts: FormFacts,
  token: string,
  state: Pick<FormPageView, 'values' | 'errors' | 'notice' | 'sourceOfFunds'>,
): FormPageView {
  const rc = link.rcNumber ? ` · RC ${link.rcNumber.replace(/^RC\s*/i, '')}` : ''
  const chosen = state.values.interest ?? facts.chosen?.interest ?? ''
  return {
    nonce: c.get('nonce'),
    company: link.company,
    footer: `${link.company}${rc}`,
    projectName: link.projectName,
    palette: paletteOf(facts.brand.colours),
    tagline: facts.brand.tagline,
    logo: facts.logo ? { src: `/apply/${token}/logo`, ...facts.logo } : null,
    form: facts.snapshot,
    email: facts.brand.contact?.email ?? null,
    interest: {
      types: facts.interest.types.map((o) => ({ ...o, noSof: !sofRequiredFor(facts, o.value) })),
      units: listedUnits(facts.interest.units, chosen).map((o) => ({
        ...o,
        noSof: !sofRequiredFor(facts, o.value),
      })),
      plans: facts.interest.plans,
    },
    chosen: facts.chosen,
    countries: countryOptions(),
    today: facts.today,
    script: true,
    ...state,
  }
}

/** The thank-you, its logo inlined: the logo route stops answering once the link is used. */
async function thanksView(
  c: Ctx,
  deps: ApplicationRouteDeps,
  link: Pick<LinkRow, 'organizationId' | 'entityId' | 'company'>,
  name: string,
  reference: string | null,
): Promise<ThanksView> {
  const brand = await brandFor(deps.db, link.organizationId, link.entityId)
  const logo = await loadLogo(deps.db, deps.storage, link.organizationId, brand.logoFileId)
  return {
    nonce: c.get('nonce'),
    company: link.company,
    palette: paletteOf(brand.colours),
    tagline: brand.tagline,
    logo: dataUriLogo(logo),
    name,
    reference,
    contact: contactRoutes(brand),
  }
}

function thanks(c: Ctx, view: ThanksView) {
  if (wantsJson(c)) {
    return c.json({
      status: 'submitted',
      title: P.thanksTitle(view.company),
      html: renderThanksBody(view),
    })
  }
  return c.html(renderThanksPage(view), 200)
}

/** "+447911123456" → { code: "44", number: "7911123456" }: the select and the field. */
function splitPhone(e164: string | null): { phoneCode: string; phone: string } | null {
  if (!e164) return null
  const digits = e164.replace(/^\+/, '')
  const match = [...COUNTRIES]
    .sort((a, b) => b.dial.length - a.dial.length)
    .find((k) => digits.startsWith(k.dial))
  return match
    ? { phoneCode: match.dial, phone: digits.slice(match.dial.length) }
    : { phoneCode: '', phone: e164 }
}

type Body = {
  fields: Record<string, string>
  files: Record<string, Uint8Array | null>
  malformed: boolean
}

/** The multipart body: text fields, at most the two named files, nothing repeated. */
async function readBody(c: Ctx): Promise<Body> {
  const raw = await c.req.parseBody({ all: true })
  const fields: Record<string, string> = {}
  const files: Record<string, Uint8Array | null> = { idScanFile: null, cacFile: null }
  let malformed = false
  for (const [name, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      malformed = true
      continue
    }
    if (typeof value === 'string') {
      if (FILE_FIELDS.has(name)) continue
      fields[name] = value
      continue
    }
    if (!FILE_FIELDS.has(name)) {
      malformed = true
      continue
    }
    // An empty part is a file input left empty (browsers without JavaScript send one).
    files[name] = value.size > 0 ? new Uint8Array(await value.arrayBuffer()) : null
  }
  return { fields, files, malformed }
}

/** What a re-render keeps: everything but the ID number, the files and the honeypot, cut short. */
function kept(fields: Record<string, string>): ApplicationValues {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'idNumber' || key === APPLICATION_HONEYPOT || FILE_FIELDS.has(key)) continue
    out[key] = value.slice(0, KEEP_MAX[key] ?? CONTACT_NAME_MAX)
  }
  return out
}

export function applicationRoutes(deps: ApplicationRouteDeps): Hono<PublicEnv> {
  const slots = deps.submitSlots ?? createSemaphore(SUBMIT_SLOTS)
  const busy = new Map<string, number>()
  const app = new Hono<PublicEnv>()

  // Shape, then limits, before any read; for a POST, the Origin, the in-flight rule and a slot.
  app.use('/apply/*', async (c, next) => {
    const nonce = randomBytes(16).toString('base64')
    c.set('nonce', nonce)
    guard(c, nonce)
    const [, , token = '', sub, ...extra] = c.req.path.split('/')
    const part: Part | null =
      extra.length > 0
        ? null
        : sub === undefined
          ? 'page'
          : sub === 'prefill' || sub === 'logo' || sub === 'thanks'
            ? sub
            : null
    const get = c.req.method === 'GET' || c.req.method === 'HEAD'
    const post = c.req.method === 'POST' && part === 'page'
    if (!part || !(get || post) || !TOKEN_SHAPE.test(token)) {
      return gone(c, { state: 'unknown' })
    }
    const kind = post ? 'submit' : part === 'logo' ? 'logo' : 'view'
    if (limited(deps.rateLimiter, token, kind) > 0) return limitedAnswer(c)
    if (!post) return next()
    const headers = { origin: c.req.header('origin'), secFetchSite: c.req.header('sec-fetch-site') }
    if (foreignPost(headers, deps.webOrigin)) {
      return wantsJson(c) ? c.json({ status: 'forbidden' }, 403) : neutral(c, 403, P.failed)
    }
    const leave = inFlight(busy, token, deps.rateLimiter.enabled)
    if (!leave) return limitedAnswer(c)
    const release = slots.tryAcquire()
    if (!release) {
      leave()
      return limitedAnswer(c)
    }
    try {
      await next()
    } finally {
      release()
      leave()
    }
  })

  /** Too big to read: nothing typed can be kept, so the form comes back with the notice. */
  const tooBig = async (c: Ctx, token: string) => {
    if (wantsJson(c)) return c.json({ status: 'too_big', message: P.tooBig }, 413)
    const lookup = await lookupApplicationLink(deps.db, deps.features, token, new Date())
    if (lookup.state !== 'live') return gone(c, lookup)
    const facts = await formFacts(deps.db, lookup.link, lookup.landOn, new Date(), { take: false })
    const view = pageView(c, lookup.link, facts, token, {
      values: {},
      errors: {},
      notice: 'too_big',
      sourceOfFunds: sofRequiredFor(facts, facts.chosen?.interest ?? ''),
    })
    return c.html(renderFormPage(view), 413)
  }

  app.post('/apply/:token', async (c) => {
    const token = c.req.param('token')
    // The body first, under its cap and deadline, before any read of the database.
    const raw = await readLimited(
      c.req.raw,
      APPLICATION_BODY_LIMIT,
      deps.bodyDeadlineMs ?? BODY_DEADLINE_MS,
    )
    if (!raw.ok && raw.reason === 'too_big') return tooBig(c, token)
    if (!raw.ok) {
      if (wantsJson(c)) return c.json({ status: 'error', message: P.sendFailed }, 408)
      return neutral(c, 408, P.sendFailed)
    }
    c.req.raw = new Request(c.req.raw, { body: raw.bytes })
    const now = new Date()
    const lookup = await lookupApplicationLink(deps.db, deps.features, token, now)
    if (lookup.state !== 'live') return gone(c, lookup, await deadBrand(deps, lookup))
    const { link } = lookup
    const body = await readBody(c)
    // The honeypot: a generic thank-you, nothing stored, the link still usable (plan §5).
    if ((body.fields[APPLICATION_HONEYPOT] ?? '').trim() !== '') {
      honeypotHits += 1
      logger.info('application_honeypot_hit', {
        requestId: requestScope().requestId,
        organizationId: link.organizationId,
        hitsSinceStart: honeypotHits,
      })
      const name = firstName(body.fields.name ?? '') || 'there'
      return thanks(c, await thanksView(c, deps, link, name, null))
    }
    const facts = await formFacts(deps.db, link, lookup.landOn, now, { take: false })
    try {
      const checked = body.malformed
        ? ({ ok: false, errors: {}, sourceOfFunds: true, malformed: true } as const)
        : checkSubmission(facts, body.fields, {
            idScanFile: body.files.idScanFile ?? null,
            cacFile: body.files.cacFile ?? null,
          })
      if (!checked.ok) {
        const malformed = 'malformed' in checked
        if (malformed || countsAsRefusal(checked.errors)) {
          const refusal = await countRefusal(deps.db, link)
          await sendAll(deps.mailer, refusal.emails)
          if (refusal.locked) return gone(c, lookup, facts.brand)
        }
        if (wantsJson(c)) {
          return malformed
            ? c.json({ status: 'error', message: P.malformed }, 422)
            : c.json({ status: 'invalid', errors: checked.errors }, 422)
        }
        const view = pageView(c, link, facts, token, {
          values: kept(body.fields),
          errors: checked.errors,
          notice: malformed ? 'malformed' : null,
          sourceOfFunds: checked.sourceOfFunds,
        })
        return c.html(renderFormPage(view), 422)
      }
      const outcome = await submitApplication(deps.db, deps.storage, link, facts.snapshot, checked)
      if (outcome.status === 'gone') return gone(c, lookup, facts.brand)
      // Without the script: to a GET, so a refresh never sends the form again.
      if (!wantsJson(c)) return c.redirect(`/apply/${token}/thanks`, 303)
      return thanks(c, await thanksView(c, deps, link, outcome.name, outcome.reference))
    } catch (error) {
      // Design §2: a fault on our side keeps what they typed (never the ID number or files).
      logger.error('public application submit failed', {
        requestId: requestScope().requestId,
        organizationId: link.organizationId,
        error: error instanceof Error ? error.name : 'unknown',
      })
      if (wantsJson(c)) return c.json({ status: 'error', message: P.serverFault }, 500)
      const view = pageView(c, link, facts, token, {
        values: kept(body.fields),
        errors: {},
        notice: 'fault',
        sourceOfFunds: sofRequiredFor(facts, body.fields.interest ?? ''),
      })
      return c.html(renderFormPage(view), 500)
    }
  })

  app.get('/apply/:token', async (c) => {
    const token = c.req.param('token')
    const now = new Date()
    const lookup = await lookupApplicationLink(deps.db, deps.features, token, now)
    if (lookup.state !== 'live') return gone(c, lookup, await deadBrand(deps, lookup))
    // The first open takes the snapshot the link is answered under (plan §2).
    const facts = await formFacts(deps.db, lookup.link, lookup.landOn, now, { take: true })
    const view = pageView(c, lookup.link, facts, token, {
      values: {},
      errors: {},
      notice: null,
      sourceOfFunds: sofRequiredFor(facts, facts.chosen?.interest ?? ''),
    })
    return c.html(renderFormPage(view), 200)
  })

  // Where a browser without the script lands after its POST (303): the thank-you for an hour.
  app.get('/apply/:token/thanks', async (c) => {
    const lookup = await lookupApplicationLink(
      deps.db,
      deps.features,
      c.req.param('token'),
      new Date(),
    )
    if (lookup.state === 'unknown') return gone(c, lookup)
    const recent = await recentThanks(deps.db, lookup.link)
    if (!recent) return gone(c, lookup, await deadBrand(deps, lookup))
    return thanks(c, await thanksView(c, deps, lookup.link, recent.name, recent.reference))
  })

  // The prefill goes only to the script (plan §5): link previews never see a name or a phone.
  app.get('/apply/:token/prefill', async (c) => {
    const lookup = await lookupApplicationLink(
      deps.db,
      deps.features,
      c.req.param('token'),
      new Date(),
    )
    if (lookup.state !== 'live') return c.json({ status: 'gone' }, 404)
    const { prefillName, prefillPhone } = lookup.link
    return c.json({ name: prefillName, ...(splitPhone(prefillPhone) ?? {}) })
  })

  app.get('/apply/:token/logo', async (c) => {
    const lookup = await lookupApplicationLink(
      deps.db,
      deps.features,
      c.req.param('token'),
      new Date(),
    )
    if (lookup.state !== 'live') return gone(c, { state: 'unknown' })
    const { link } = lookup
    const brand = await brandFor(deps.db, link.organizationId, link.entityId)
    const logo = await loadLogo(deps.db, deps.storage, link.organizationId, brand.logoFileId)
    if (!logo) return gone(c, { state: 'unknown' })
    c.header('Content-Type', logo.contentType)
    return c.body(new Uint8Array(logo.bytes), 200)
  })

  app.onError((error, c) => {
    // The error's name only: a message could carry what someone typed.
    logger.error('public application form failed', {
      requestId: requestScope().requestId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    if (wantsJson(c)) return c.json({ status: 'error', message: P.serverFault }, 500)
    return neutral(c, 500, P.failed, { href: c.req.path, label: P.tryAgain })
  })

  return app
}

/** A dead link's brand, for its contact line (unknown tokens name nobody). */
async function deadBrand(
  deps: ApplicationRouteDeps,
  lookup: LinkLookup,
): Promise<ResolvedBrand | null> {
  if (lookup.state === 'unknown') return null
  return brandFor(deps.db, lookup.link.organizationId, lookup.link.entityId)
}

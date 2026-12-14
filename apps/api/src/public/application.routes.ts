import { randomBytes } from 'node:crypto'
import {
  APPLICATION_WORDS,
  type ApplicationValues,
  COUNTRIES,
  firstName,
  APPLICATION_PAGE_WORDS as P,
} from '@vento/shared'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { loadLogo } from '@/documents/pdf/brand'
import { paletteOf } from '@/documents/price-sheet-view'
import { type Mailer, sendAll } from '@/email/mailer'
import { logger } from '@/lib/logger'
import type { RateLimiter } from '@/lib/rate-limit'
import { requestScope } from '@/lib/request-scope'
import { createSemaphore, type Semaphore } from '@/lib/semaphore'
import { brandFor, type ResolvedBrand } from '@/modules/branding/brand-for'
import {
  countryOptions,
  type FormFacts,
  formFacts,
  type LinkLookup,
  type LinkRow,
  lookupApplicationLink,
  sofRequiredFor,
} from '@/modules/sales/applications/public-model'
import { countRefusal } from '@/modules/sales/applications/refusals'
import { checkSubmission, submitApplication } from '@/modules/sales/applications/submit'
import { hashToken, TOKEN_SHAPE } from '@/modules/sales/price-sheet-links'
import {
  type ContactRoute,
  type FormPageView,
  renderFormPage,
  renderThanksBody,
  renderThanksPage,
  type ThanksView,
} from './application-html'
import { type NeutralLink, renderNeutralPage } from './page-frame'
import type { PublicDeps, PublicEnv } from './price-sheet.routes'

// The public application form (decision 0046, plan §5): `/apply/<token>` and its `/prefill` and
// `/logo`, served by the API before Better Auth, so no session is read and no cookie set. Order
// per request: the path's shape, the rate limits (a guessed token costs a counter, never a read),
// for a POST the Origin, the submit slots and the body limit, then one indexed read by the token's
// hash and the live checks. Every dead link reads the same ("used or has expired"); an unknown
// token names nobody. Views aren't audited. Bodies are never logged, and the token never reaches a
// log line (`loggedPath`).

const VIEWS_PER_IP = { max: 20, windowMs: 60_000 }
const VIEWS_PER_TOKEN = { max: 120, windowMs: 60 * 60_000 }
const SUBMITS_PER_IP = { max: 5, windowMs: 60_000 }
const SUBMITS_PER_TOKEN = { max: 10, windowMs: 60 * 60_000 }
/** The logo is an image on the page, not a view; its own looser cap still bounds the reads. */
const LOGO_PER_IP = { max: 60, windowMs: 60_000 }
/** Two files of 10 MB and the fields, with room for multipart's framing (plan §5). */
export const APPLICATION_BODY_LIMIT = 21 * 1024 * 1024
/** Submits parsed at once per instance: each holds its files in memory (decision 0046). */
const SUBMIT_SLOTS = 4
const RETRY_AFTER = '60'
const TITLE = 'Application'

const FILE_FIELDS = new Set(['idScanFile', 'cacFile'])

export type ApplicationRouteDeps = PublicDeps & {
  mailer: Mailer
  /** The web app's origin: a POST from anywhere else is refused. */
  webOrigin: string
  /** Tests pass their own. */
  submitSlots?: Semaphore
}

type Ctx = Context<PublicEnv>
type Part = 'page' | 'prefill' | 'logo'

/** The headers every answer carries, 404, 413 and 429 included (0044's set, the form's CSP). */
function guard(c: Ctx, nonce: string): void {
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'self'; style-src 'nonce-${nonce}'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  )
}

const wantsJson = (c: Ctx) => (c.req.header('accept') ?? '').includes('application/json')

function neutral(c: Ctx, status: 403 | 404 | 429 | 500 | 503, message: string, link?: NeutralLink) {
  if (status === 429) c.header('Retry-After', RETRY_AFTER)
  return c.html(renderNeutralPage(c.get('nonce'), message, link, TITLE), status)
}

/** The answer for a link that can't be used: JSON for the script, else the page. */
function gone(c: Ctx, lookup: LinkLookup, brand: ResolvedBrand | null = null) {
  const company = lookup.state === 'unknown' ? null : lookup.link.company
  const message = APPLICATION_WORDS.usedLink(company)
  if (wantsJson(c)) return c.json({ status: 'gone', message }, 404)
  return neutral(c, 404, message, company && brand ? contactRoute(company, brand) : undefined)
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
  const ip = requestScope().ip ?? 'unknown'
  if (kind === 'logo') return limiter.hit(`a:logo:${ip}`, LOGO_PER_IP.max, LOGO_PER_IP.windowMs)
  const [perIp, perToken] =
    kind === 'submit' ? [SUBMITS_PER_IP, SUBMITS_PER_TOKEN] : [VIEWS_PER_IP, VIEWS_PER_TOKEN]
  const wait = limiter.hit(`a:${kind}:ip:${ip}`, perIp.max, perIp.windowMs)
  if (wait > 0) return wait
  const key = hashToken(token).toString('base64url')
  return limiter.hit(`a:${kind}:token:${key}`, perToken.max, perToken.windowMs)
}

function pageView(
  c: Ctx,
  link: LinkRow,
  facts: FormFacts,
  token: string,
  state: Pick<FormPageView, 'values' | 'errors' | 'notice' | 'sourceOfFunds'>,
): FormPageView {
  const rc = link.rcNumber ? ` · RC ${link.rcNumber.replace(/^RC\s*/i, '')}` : ''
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
      units: facts.interest.units.map((o) => ({ ...o, noSof: !sofRequiredFor(facts, o.value) })),
      plans: facts.interest.plans,
    },
    chosen: facts.chosen,
    countries: countryOptions(),
    today: facts.today,
    script: true,
    ...state,
  }
}

function thanksView(
  c: Ctx,
  link: LinkRow,
  facts: FormFacts,
  token: string,
  name: string,
  reference: string | null,
): ThanksView {
  return {
    nonce: c.get('nonce'),
    company: link.company,
    palette: paletteOf(facts.brand.colours),
    tagline: facts.brand.tagline,
    logo: facts.logo ? { src: `/apply/${token}/logo`, ...facts.logo } : null,
    name,
    reference,
    contact: contactRoutes(facts.brand),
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

/** What a re-render keeps: everything but the ID number, the files and the honeypot. */
function kept(fields: Record<string, string>): ApplicationValues {
  const { idNumber: _id, website: _hp, ...rest } = fields
  return rest
}

export function applicationRoutes(deps: ApplicationRouteDeps): Hono<PublicEnv> {
  const slots = deps.submitSlots ?? createSemaphore(SUBMIT_SLOTS)
  const app = new Hono<PublicEnv>()

  // Shape, then limits, before any read; for a POST, the Origin and a submit slot too.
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
          : sub === 'prefill' || sub === 'logo'
            ? sub
            : null
    const get = c.req.method === 'GET' || c.req.method === 'HEAD'
    const post = c.req.method === 'POST' && part === 'page'
    if (!part || !(get || post) || !TOKEN_SHAPE.test(token)) {
      return gone(c, { state: 'unknown' })
    }
    const kind = post ? 'submit' : part === 'logo' ? 'logo' : 'view'
    if (limited(deps.rateLimiter, token, kind) > 0) {
      if (wantsJson(c)) {
        c.header('Retry-After', RETRY_AFTER)
        return c.json({ status: 'limited', message: P.tooMany }, 429)
      }
      return neutral(c, 429, P.rateLimited)
    }
    if (!post) return next()
    const origin = c.req.header('origin')
    if (origin !== undefined && origin !== deps.webOrigin) {
      return wantsJson(c) ? c.json({ status: 'forbidden' }, 403) : neutral(c, 403, P.failed)
    }
    const release = slots.tryAcquire()
    if (!release) {
      if (wantsJson(c)) return c.json({ status: 'limited', message: P.tooMany }, 429)
      return neutral(c, 429, P.rateLimited)
    }
    try {
      await next()
    } finally {
      release()
    }
  })

  app.post(
    '/apply/:token',
    bodyLimit({
      maxSize: APPLICATION_BODY_LIMIT,
      onError: async (c) => {
        // Too big to read: nothing typed can be kept, so the form comes back with the notice.
        if (wantsJson(c)) return c.json({ status: 'too_big', message: P.tooBig }, 413)
        const token = c.req.param('token') ?? ''
        const lookup = await lookupApplicationLink(deps.db, deps.features, token, new Date())
        if (lookup.state !== 'live') return gone(c, lookup)
        const facts = await formFacts(deps.db, lookup.link, lookup.landOn, new Date(), {
          take: false,
        })
        const view = pageView(c, lookup.link, facts, token, {
          values: {},
          errors: {},
          notice: 'too_big',
          sourceOfFunds: sofRequiredFor(facts, facts.chosen?.interest ?? ''),
        })
        return c.html(renderFormPage(view), 413)
      },
    }),
    async (c) => {
      const token = c.req.param('token')
      const now = new Date()
      const lookup = await lookupApplicationLink(deps.db, deps.features, token, now)
      if (lookup.state !== 'live') return gone(c, lookup, await deadBrand(deps, lookup))
      const { link } = lookup
      const body = await readBody(c)
      // The honeypot: a generic thank-you, nothing stored, the link still usable (plan §5).
      if ((body.fields.website ?? '').trim() !== '') {
        const facts = await formFacts(deps.db, link, lookup.landOn, now, { take: false })
        const name = firstName(body.fields.name ?? '') || 'there'
        return thanks(c, thanksView(c, link, facts, token, name, null))
      }
      const facts = await formFacts(deps.db, link, lookup.landOn, now, { take: false })
      try {
        const checked = body.malformed
          ? ({
              ok: false,
              errors: { idScanFile: P.photo.unreadable },
              sourceOfFunds: true,
            } as const)
          : checkSubmission(facts, body.fields, {
              idScanFile: body.files.idScanFile ?? null,
              cacFile: body.files.cacFile ?? null,
            })
        if (!checked.ok) {
          const refusal = await countRefusal(deps.db, link)
          await sendAll(deps.mailer, refusal.emails)
          if (refusal.locked) return gone(c, lookup, facts.brand)
          if (wantsJson(c)) return c.json({ status: 'invalid', errors: checked.errors }, 422)
          const view = pageView(c, link, facts, token, {
            values: kept(body.fields),
            errors: checked.errors,
            notice: null,
            sourceOfFunds: checked.sourceOfFunds,
          })
          return c.html(renderFormPage(view), 422)
        }
        const outcome = await submitApplication(
          deps.db,
          deps.storage,
          link,
          facts.snapshot,
          checked,
        )
        if (outcome.status === 'gone') return gone(c, lookup, facts.brand)
        return thanks(c, thanksView(c, link, facts, token, outcome.name, outcome.reference))
      } catch (error) {
        // Design §2: a fault on our side keeps what they typed (never the ID number or files).
        logger.error('public application submit failed', {
          requestId: requestScope().requestId,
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
    },
  )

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

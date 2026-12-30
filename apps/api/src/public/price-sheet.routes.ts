import { randomBytes } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import { PRICE_SHEET_WORDS } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import type { DbOrTx } from '@/db/client'
import { entities, priceSheetLinks, projects } from '@/db/schema'
import { loadLogo, logoSize } from '@/documents/pdf/brand'
import { logger } from '@/lib/logger'
import { addressKey, type RateLimiter } from '@/lib/rate-limit'
import { requestScope } from '@/lib/request-scope'
import type { Semaphore } from '@/lib/semaphore'
import { contentDisposition } from '@/modules/files/files.records'
import { hashToken, TOKEN_SHAPE, turnOffLinksFor } from '@/modules/sales/price-sheet-links'
import {
  loadPriceSheet,
  type PriceSheetFacts,
  publicReader,
} from '@/modules/sales/price-sheet-model'
import {
  PDF_RENDER_SLOTS,
  sheetFilename,
  sheetHtml,
  sheetPdf,
} from '@/modules/sales/price-sheet-render'
import { organizationAvailability } from '@/platform/availability'
import type { FeatureStore } from '@/platform/feature-store'
import { loadOrganizationPlan } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import { renderNeutralPage } from './page-frame'

// The public price sheet (decision 0044, plan §5): the only page a buyer opens with no account.
// Not oRPC and mounted before Better Auth, so it reads no session and sets no cookie. Order per
// request: the token's shape, the rate limits, then one indexed read by the token's hash (the
// organization comes from that row), the live checks, the model, the render. Every dead cause
// (unknown, turned off, archived, Sales off) answers the same neutral 404, so a response never
// says whether a token ever existed or whose it was. Views aren't audited (no personal data).

const PER_IP = { max: 30, windowMs: 60_000 }
const PER_TOKEN = { max: 600, windowMs: 60 * 60_000 }
const RETRY_AFTER = '60'

export type PublicDeps = {
  db: DbOrTx
  storage: Storage
  rateLimiter: RateLimiter
  features: FeatureStore
  /** Tests pass their own; the server shares PDF_RENDER_SLOTS with staff renders. */
  pdfSlots?: Semaphore
}

export type PublicEnv = { Variables: { nonce: string } }
type Ctx = Context<PublicEnv>

type Live = { organizationId: string; projectId: string; facts: PriceSheetFacts }

/** The headers every answer carries, 404 and 429 included. */
function guard(c: Ctx, nonce: string): void {
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; img-src 'self'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  )
}

function neutral(c: Ctx, nonce: string, status: 404 | 429 | 503, message: string, retry?: string) {
  if (status === 429) c.header('Retry-After', RETRY_AFTER)
  const link = retry ? { href: retry, label: 'Try again' } : undefined
  return c.html(renderNeutralPage(nonce, message, link), status)
}

/** The link's row and its project, when everything about it is still live; null otherwise. */
async function liveLink(deps: PublicDeps, token: string, now: Date): Promise<Live | null> {
  const [row] = await deps.db
    .select({
      organizationId: priceSheetLinks.organizationId,
      projectId: priceSheetLinks.projectId,
    })
    .from(priceSheetLinks)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, priceSheetLinks.organizationId),
        eq(projects.id, priceSheetLinks.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .where(
      and(
        eq(priceSheetLinks.tokenHash, hashToken(token)),
        isNull(priceSheetLinks.turnedOffAt),
        isNull(projects.archivedAt),
        sql`${entities.status} <> 'archived'`,
      ),
    )
  if (!row) return null
  // Sales switched off (plan, kill switch, override) reads exactly like a dead link.
  const plan = await loadOrganizationPlan(deps.db, row.organizationId)
  const features = organizationAvailability(
    await deps.features.get(),
    { organizationId: row.organizationId, ...plan },
    now,
  )
  if (!features.has('sales')) {
    // Sales going away ends the link for good, like an archive: it doesn't come back with Sales.
    // Availability also changes with time (a trial or an override ending), with no event to hook,
    // so the first visit after it went is what turns it off; until then it already answers 404.
    await turnOffLinksFor(
      deps.db,
      row.organizationId,
      { projectIds: [row.projectId] },
      'feature_off',
    )
    return null
  }
  const facts = await loadPriceSheet(
    deps.db,
    row.organizationId,
    row.projectId,
    now,
    publicReader(features.has('land')),
  )
  if (!facts || facts.archived) return null
  return { organizationId: row.organizationId, projectId: row.projectId, facts }
}

/**
 * Seconds to wait, or 0. A PDF costs `weight` hits on both limits. The per-token counter is only
 * touched once the address is within its limit, so random tokens from one address can't fill
 * the limiter's map (each new token is a new key).
 */
function limited(limiter: RateLimiter, token: string, weight: number): number {
  const ip = addressKey(requestScope().ip)
  let wait = 0
  for (let i = 0; i < weight; i += 1) {
    wait = Math.max(wait, limiter.hit(`p:ip:${ip}`, PER_IP.max, PER_IP.windowMs))
  }
  if (wait > 0) return wait
  const tokenKey = hashToken(token).toString('base64url')
  for (let i = 0; i < weight; i += 1) {
    wait = Math.max(wait, limiter.hit(`p:token:${tokenKey}`, PER_TOKEN.max, PER_TOKEN.windowMs))
  }
  return wait
}

export function priceSheetRoutes(deps: PublicDeps): Hono<PublicEnv> {
  const slots = deps.pdfSlots ?? PDF_RENDER_SLOTS
  const app = new Hono<PublicEnv>()

  // Shape, then limits, before any read: a guessed token costs at most a counter.
  app.use('/p/*', async (c, next) => {
    const nonce = randomBytes(16).toString('base64')
    c.set('nonce', nonce)
    guard(c, nonce)
    const [, , token = '', part, ...extra] = c.req.path.split('/')
    const known = extra.length === 0 && (part === undefined || part === 'pdf' || part === 'logo')
    // Shape first: a malformed address costs no counter and no read.
    if ((c.req.method !== 'GET' && c.req.method !== 'HEAD') || !known || !TOKEN_SHAPE.test(token)) {
      return neutral(c, nonce, 404, PRICE_SHEET_WORDS.gone)
    }
    if (limited(deps.rateLimiter, token, part === 'pdf' ? 2 : 1) > 0) {
      return neutral(c, nonce, 429, PRICE_SHEET_WORDS.tooMany)
    }
    await next()
  })

  app.get('/p/:token', async (c) => {
    const nonce = c.get('nonce')
    const token = c.req.param('token')
    const live = await liveLink(deps, token, new Date())
    if (!live) return neutral(c, nonce, 404, PRICE_SHEET_WORDS.gone)
    const { facts } = live
    const logo = await logoSize(deps.db, live.organizationId, facts.brand.logoFileId)
    const page = sheetHtml(facts.model, facts.brand, {
      nonce,
      logo: logo ? { src: `/p/${token}/logo`, ...logo } : null,
      pdfHref: `/p/${token}/pdf`,
    })
    // No prices and all taken are real answers about a live link: 200 with the message.
    return c.html(page, 200)
  })

  app.get('/p/:token/pdf', async (c) => {
    const nonce = c.get('nonce')
    const token = c.req.param('token')
    // The cap is shared with staff renders; refuse before the reads when it's already full.
    if (slots.full) return neutral(c, nonce, 429, PRICE_SHEET_WORDS.tooMany)
    const live = await liveLink(deps, token, new Date())
    if (!live) return neutral(c, nonce, 404, PRICE_SHEET_WORDS.gone)
    const { facts } = live
    // Nothing to print: the page says why.
    if (facts.model.state !== 'ready') return c.redirect(`/p/${token}`, 303)
    const logo = await loadLogo(deps.db, deps.storage, live.organizationId, facts.brand.logoFileId)
    let bytes: Uint8Array
    try {
      bytes = await sheetPdf(live.organizationId, facts.model, facts.brand, logo, slots)
    } catch (error) {
      if (error instanceof ORPCError && error.code === 'TOO_MANY_REQUESTS') {
        return neutral(c, nonce, 429, PRICE_SHEET_WORDS.tooMany)
      }
      // sheetPdf logged it without the model.
      return neutral(c, nonce, 503, PRICE_SHEET_WORDS.pdfFailed, `/p/${token}/pdf`)
    }
    const name = sheetFilename(`${facts.model.card.name} price sheet`, facts.model.asAt)
    c.header('Content-Type', 'application/pdf')
    c.header('Content-Disposition', contentDisposition('attachment', name))
    return c.body(new Uint8Array(bytes), 200)
  })

  app.get('/p/:token/logo', async (c) => {
    const nonce = c.get('nonce')
    const live = await liveLink(deps, c.req.param('token'), new Date())
    const logo = live
      ? await loadLogo(deps.db, deps.storage, live.organizationId, live.facts.brand.logoFileId)
      : null
    if (!live || !logo) return neutral(c, nonce, 404, PRICE_SHEET_WORDS.gone)
    c.header('Content-Type', logo.contentType)
    return c.body(new Uint8Array(logo.bytes), 200)
  })

  app.onError((error, c) => {
    logger.error('public price sheet failed', {
      requestId: requestScope().requestId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return neutral(c, c.get('nonce'), 503, PRICE_SHEET_WORDS.failed)
  })

  return app
}

/**
 * The request log's path: a share, application or payment link token is a credential, so it never
 * reaches a log line (`/p/<token>/pdf`, `/apply/<token>/prefill`, `/pay/<token>/done` keep only
 * what follows the token).
 */
export function loggedPath(path: string): string {
  // Any segment shaped like a token, wherever it sits (`/apply//x`, `/APPLY/…`), and the first
  // segment under /p, /apply and /pay whatever its shape: a token never reaches a log line.
  return path
    .replace(/^\/(p|apply|pay)\/[^/]*/i, (_, root: string) => `/${root}/<redacted>`)
    .replace(/(?<=\/)[A-Za-z0-9_-]{22}(?=\/|$)/g, '<redacted>')
}

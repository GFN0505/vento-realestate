import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { PAYSTACK_WEBHOOK_NOT_LIVE_MESSAGE } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { addressKey, type RateLimiter } from '@/lib/rate-limit'
import { requestScope } from '@/lib/request-scope'
import { openIntegrationSecret } from '@/pii/integration-secrets'

// Paystack's webhooks (Finance slice 11 plan §5 "Webhook"; decisions 0061, 0087). Not oRPC and
// mounted before Better Auth and the cross-site check: it reads no session, sets no cookie and is
// never feature-gated, so money arriving for an organization that lost `finance.paystack` is
// still kept. The address names a Paystack account's lineage (`account_ref`), so a key rotation
// needs no change on Paystack's dashboard: the signature is tried against the keys of the
// lineage's live, replaced and disconnected connections, newest first, with a constant-time
// compare over the raw body. A key still waiting for approval verifies nothing: its event gets
// 503, so Paystack retries it once the connection is live (or gives up after its retries if it
// never is). The organization comes from the connection that matched, never from the body. A
// verified event is stored once (unique on provider, lineage, mode, event and reference) and
// answered 200 at once. Finance slice 12 processes it: a new row is handed to `followUp` after the
// answer (setImmediate), which verifies and settles it in this process, and the sweep picks up
// whatever that misses. The route imports nothing of Finance: app.ts wires the callback. The body
// holds buyers' names and emails, so it is never logged.
//
// Limits: Paystack delivers from a few fixed addresses, so an address is limited on its failures
// only (400, 401, 404, 413), and a lineage's counter is spent only once the address is under its
// limit, so one address's junk can't use up the lineage Paystack delivers to.

export const WEBHOOK_BODY_MAX = 256 * 1024
/** Per address and per lineage, a minute (Paystack retries in bursts). */
export const WEBHOOK_LIMITS = { perIp: 300, perLineage: 1200 } as const
/** The answers that count against the sending address. */
const FAILURES = new Set([400, 401, 404, 413])
/** Keys tried per lineage: newest first (decision 0087). */
const KEYS_TRIED = 5

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type WebhookDeps = {
  db: DbOrTx
  rateLimiter: RateLimiter
  /** Processes a newly stored event after the 200 (Finance slice 12). Must never throw. */
  followUp?: (organizationId: string, eventId: string) => void
}

type Candidate = {
  id: string
  organization_id: string
  entity_id: string
  account_ref: string
  status: 'pending' | 'live' | 'replaced' | 'disconnected'
  mode: 'test' | 'live'
  ciphertext: Buffer
  key_id: string
}

/** The lineage's decided keys, newest first, and its pending one (tried only to say "wait"). */
async function lineage(db: DbOrTx, accountRef: string): Promise<Candidate[]> {
  const columns = sql`id, organization_id, entity_id, account_ref, status::text as status,
    mode::text as mode, secret_key_ciphertext as ciphertext, secret_key_key_id as key_id,
    created_at`
  const result = await db.execute<Candidate>(sql`
    (select ${columns} from paystack_connections
      where account_ref = ${accountRef} and status in ('live', 'replaced', 'disconnected')
        and secret_key_ciphertext is not null
      order by created_at desc nulls last, id desc
      limit ${KEYS_TRIED})
    union all
    (select ${columns} from paystack_connections
      where account_ref = ${accountRef} and status = 'pending'
        and secret_key_ciphertext is not null
      limit 1)`)
  return result.rows
}

/** Constant-time: the same work whatever the header holds; only its length short-circuits. */
function signatureMatches(secretKey: string, raw: Buffer, signature: Buffer): boolean {
  const expected = Buffer.from(createHmac('sha512', secretKey).update(raw).digest('hex'), 'utf8')
  return expected.length === signature.length && timingSafeEqual(expected, signature)
}

/**
 * The connection whose key signed this body, or null; a decided one before a pending one.
 * Opening a key never leaves this file.
 */
async function signer(
  db: DbOrTx,
  candidates: readonly Candidate[],
  raw: Buffer,
  signature: Buffer,
): Promise<Candidate | null> {
  let found: Candidate | null = null
  // Every candidate is tried, so the answer's timing doesn't say which key matched.
  for (const c of candidates) {
    const key = await openIntegrationSecret(
      db,
      { organizationId: c.organization_id, connectionId: c.id, field: 'secret_key' },
      { ciphertext: c.ciphertext, keyId: c.key_id },
    )
    const matched = signatureMatches(key, raw, signature)
    if (matched && (!found || (found.status === 'pending' && c.status !== 'pending'))) found = c
  }
  return found
}

/** Paystack's text less any NUL, which Postgres jsonb can't hold (the signature saw the raw). */
function withoutNul(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('\u0000', '')
  if (Array.isArray(value)) return value.map(withoutNul)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k.replaceAll('\u0000', ''), withoutNul(v)]),
    )
  }
  return value
}

type Parsed = { event: string; reference: string; payload: unknown }

/**
 * The event and reference Paystack's body names: `data.reference`, else `data.id`, else the
 * body's SHA-256 (an event with neither is still kept once). Null when it isn't an event.
 */
export function eventOf(text: string): Parsed | null {
  let body: unknown
  try {
    body = withoutNul(JSON.parse(text))
  } catch {
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const record = body as { event?: unknown; data?: unknown }
  if (typeof record.event !== 'string' || record.event.length < 1 || record.event.length > 80) {
    return null
  }
  const data =
    typeof record.data === 'object' && record.data !== null
      ? (record.data as { reference?: unknown; id?: unknown })
      : {}
  const ref =
    typeof data.reference === 'string' && data.reference.length > 0
      ? data.reference
      : typeof data.id === 'string' || typeof data.id === 'number'
        ? String(data.id)
        : ''
  const reference =
    ref.length > 0 && ref.length <= 200 ? ref : createHash('sha256').update(text).digest('hex')
  return { event: record.event, reference, payload: body }
}

const received = (c: Context) => c.json({ received: true }, 200)

export function paystackWebhookRoutes(deps: WebhookDeps): Hono {
  const app = new Hono()
  const path = '/api/webhooks/paystack/:accountRef'

  // Limits first: a guessed address costs a counter and nothing else.
  app.use(path, async (c, next) => {
    c.header('Cache-Control', 'no-store')
    const ipKey = `wh:ip:${addressKey(requestScope().ip)}`
    const limited = (wait: number) => {
      c.header('Retry-After', String(wait))
      return c.json({ message: 'Too many requests' }, 429)
    }
    const ipWait = deps.rateLimiter.peek(ipKey, WEBHOOK_LIMITS.perIp)
    if (ipWait > 0) return limited(ipWait)
    const accountRef = c.req.param('accountRef') ?? ''
    if (!UUID.test(accountRef)) {
      deps.rateLimiter.hit(ipKey, WEBHOOK_LIMITS.perIp)
      return c.json({ message: 'Not found' }, 404)
    }
    const wait = deps.rateLimiter.hit(
      `wh:lineage:${accountRef.toLowerCase()}`,
      WEBHOOK_LIMITS.perLineage,
    )
    if (wait > 0) return limited(wait)
    await next()
    // Only failures count against the address.
    if (FAILURES.has(c.res.status)) deps.rateLimiter.hit(ipKey, WEBHOOK_LIMITS.perIp)
  })
  app.use(
    path,
    bodyLimit({
      maxSize: WEBHOOK_BODY_MAX,
      onError: (c) => c.json({ message: 'Too large' }, 413),
    }),
  )

  app.post(path, async (c) => {
    const accountRef = c.req.param('accountRef').toLowerCase()
    const raw = Buffer.from(await c.req.arrayBuffer())
    const candidates = await lineage(deps.db, accountRef)
    if (candidates.length === 0) return c.json({ message: 'Not found' }, 404)
    const header = c.req.header('x-paystack-signature') ?? ''
    const match = await signer(deps.db, candidates, raw, Buffer.from(header.toLowerCase(), 'utf8'))
    if (!match) {
      logger.warn('Refused a Paystack webhook: the signature did not match', {
        requestId: requestScope().requestId,
        accountRef,
      })
      return c.json({ message: 'Invalid signature' }, 401)
    }
    if (match.status === 'pending') {
      // Signed by a key still waiting for approval: not stored; Paystack retries non-2xx.
      return c.json({ message: PAYSTACK_WEBHOOK_NOT_LIVE_MESSAGE }, 503)
    }
    const parsed = eventOf(raw.toString('utf8'))
    if (!parsed) return c.json({ message: 'Not an event' }, 400)
    const stored = await deps.db.execute<{ id: string }>(sql`
      insert into provider_events (organization_id, entity_id, connection_id, account_ref,
        provider, event, reference, mode, payload)
      values (${match.organization_id}, ${match.entity_id}, ${match.id}, ${match.account_ref},
        'paystack', ${parsed.event}, ${parsed.reference}, ${match.mode},
        ${JSON.stringify(parsed.payload)}::jsonb)
      on conflict on constraint provider_events_reference_unique do nothing
      returning id`)
    // A repeat delivery is already stored (and processed or due): nothing more to do.
    const eventId = stored.rows[0]?.id
    const followUp = deps.followUp
    if (eventId && followUp) {
      const organizationId = match.organization_id
      setImmediate(() => followUp(organizationId, eventId))
    }
    return received(c)
  })

  return app
}

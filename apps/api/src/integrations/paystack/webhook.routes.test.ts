import { createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import {
  connected,
  KEY,
  paystackWorld,
  prepareAs,
  testKey,
} from '@/modules/finance/paystack/paystack.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { eventOf, WEBHOOK_BODY_MAX, WEBHOOK_LIMITS } from './webhook'

// Paystack's webhook over HTTP (Finance slice 11 plan §5 "Webhook", §9; decisions 0061, 0087):
// the address names a lineage, the signature is an HMAC-SHA512 hex of the raw body under one of
// its keys, a verified event is stored once and answered 200, and nothing else is stored. The
// organization comes from the connection, never the body. Fixtures are signed here with the
// test key; the header format matches what Paystack documents for `x-paystack-signature`
// (checked against third-party write-ups of Paystack's docs, December 2026: unverified against
// paystack.com itself, which refused automated reads).

afterEach(() => {
  vi.restoreAllMocks()
})

const T = { timeout: 60_000 }

function appOn(
  db: DbOrTx,
  limiter: RateLimiter = createRateLimiter(true),
  followUp: ((organizationId: string, eventId: string) => void) | null = null,
) {
  return createApp({
    db: db as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    rateLimiter: limiter,
    publicRateLimiter: limiter,
    // Slice 12's settling is tested in money/; here only that a new event is handed over.
    webhookFollowUp: followUp,
  })
}

const sign = (key: string, body: string) => createHmac('sha512', key).update(body).digest('hex')

const charge = (reference: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: 'charge.success',
    data: {
      reference,
      amount: 2550000000,
      currency: 'NGN',
      customer: { email: 'adaeze.okonkwo@example.com' },
      ...extra,
    },
  })

function post(
  app: ReturnType<typeof appOn>,
  ref: string,
  body: string,
  signature: string | null,
  ip = '52.31.139.75',
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-forwarded-for': ip,
  }
  if (signature !== null) headers['x-paystack-signature'] = signature
  return app.request(`/api/webhooks/paystack/${ref}`, { method: 'POST', headers, body })
}

async function events(tx: DbOrTx, organizationId: string) {
  const r = await tx.execute<{
    event: string
    reference: string
    connection_id: string
    entity_id: string
    mode: string
    status: string
  }>(sql`select event, reference, connection_id, entity_id, mode::text as mode, status::text as status
    from provider_events where organization_id = ${organizationId} order by received_at, id`)
  return r.rows
}

describe('POST /api/webhooks/paystack/:accountRef', T, () => {
  it('stores a signed event once, for the connection’s organization, and answers 200', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const app = appOn(tx)
      const body = charge('VNT-RCP-0001')
      const res = await post(app, connectionId, body, sign(KEY, body))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ received: true })
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(res.headers.get('cache-control')).toBe('no-store')
      // Paystack retries: the duplicate is answered 200 and stored nothing new.
      const again = await post(app, connectionId, body, sign(KEY, body))
      expect(again.status).toBe(200)
      expect(await events(tx, w.org.id)).toEqual([
        {
          event: 'charge.success',
          reference: 'VNT-RCP-0001',
          connection_id: connectionId,
          entity_id: w.victoria.id,
          mode: 'test',
          status: 'received',
        },
      ])
    }))

  it('keeps events in whatever order they arrive, each once', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const app = appOn(tx)
      const late = JSON.stringify({ event: 'transfer.success', data: { reference: 'TRF-2' } })
      const early = charge('TRF-2')
      for (const body of [late, early, late]) {
        expect((await post(app, connectionId, body, sign(KEY, body))).status).toBe(200)
      }
      expect((await events(tx, w.org.id)).map((e) => e.event)).toEqual([
        'transfer.success',
        'charge.success',
      ])
    }))

  it('refuses a missing, wrong or tampered signature with 401, storing nothing and logging no body', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const app = appOn(tx)
      const warn = vi.spyOn(logger, 'warn')
      const body = charge('VNT-RCP-0002')
      const tampered = charge('VNT-RCP-0002', { amount: 1 })
      for (const [b, s] of [
        [body, null],
        [body, 'abc'],
        [body, sign(testKey('Other'), body)],
        [tampered, sign(KEY, body)],
        [body, sign(KEY, body).toUpperCase().slice(0, 127)],
      ] as const) {
        expect((await post(app, connectionId, b, s)).status).toBe(401)
      }
      expect(await events(tx, w.org.id)).toEqual([])
      const logged = JSON.stringify(warn.mock.calls)
      expect(logged).not.toContain('adaeze')
      expect(logged).not.toContain(KEY)
    }))

  it('refuses another lineage’s key, even in the same organization', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const pvKey = testKey('Park')
      await connected(w, { key: pvKey, entityId: w.parkview.id, account: w.access })
      const body = charge('VNT-RCP-0003')
      expect((await post(appOn(tx), connectionId, body, sign(pvKey, body))).status).toBe(401)
    }))

  it('verifies a replaced, disconnected or rotated key on the same address', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const rotated = testKey('Rotated')
      await connected(w, { key: rotated })
      const app = appOn(tx)
      const one = charge('LATE-1')
      const two = charge('NEW-1')
      expect((await post(app, connectionId, one, sign(KEY, one))).status).toBe(200)
      expect((await post(app, connectionId, two, sign(rotated, two))).status).toBe(200)
      await tx.execute(sql`update paystack_connections set status = 'disconnected', ended_at = now()
        where organization_id = ${w.org.id} and status = 'live'`)
      const three = charge('AFTER-1')
      expect((await post(app, connectionId, three, sign(rotated, three))).status).toBe(200)
      const rows = await events(tx, w.org.id)
      expect(rows.map((r) => r.reference)).toEqual(['LATE-1', 'NEW-1', 'AFTER-1'])
      // Each event is stored against the connection whose key signed it.
      expect(new Set(rows.map((r) => r.connection_id)).size).toBe(2)
    }))

  it('answers 503 for a key waiting for approval, 404 for a cancelled one, an unknown or a malformed address', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w)
      const app = appOn(tx)
      const body = charge('X-1')
      // Pending (tested, not yet approved) verifies nothing: 503, so Paystack retries it later.
      const waiting = await post(app, pendingId, body, sign(KEY, body))
      expect(waiting.status).toBe(503)
      expect(await waiting.json()).toEqual({ message: 'This connection is waiting for approval.' })
      expect(await events(tx, w.org.id)).toEqual([])
      await prepareAs(w.ctx.aisha, w, { key: testKey('Again') })
      const other = charge('X-2')
      expect((await post(app, pendingId, other, sign(KEY, other))).status).toBe(404)
      const unknown = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
      expect((await post(app, unknown, body, sign(KEY, body))).status).toBe(404)
      expect((await post(app, 'not-a-uuid', body, sign(KEY, body))).status).toBe(404)
    }))

  it('still stores events with Paystack turned off for the organization', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const body = charge('OFF-1')
      expect((await post(appOn(tx), connectionId, body, sign(KEY, body))).status).toBe(200)
      expect(await events(tx, w.org.id)).toHaveLength(1)
    }))

  it('takes the organization from the connection, whatever the body says', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const other = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const body = charge('ORG-1', { metadata: { organizationId: other.org.id } })
      expect((await post(appOn(tx), connectionId, body, sign(KEY, body))).status).toBe(200)
      expect(await events(tx, w.org.id)).toHaveLength(1)
      expect(await events(tx, other.org.id)).toEqual([])
    }))

  it('keeps a test and a live event with the same reference apart', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const test = await connected(w)
      await tx.execute(sql`update paystack_connections set status = 'disconnected', ended_at = now()
        where organization_id = ${w.org.id} and status = 'live'`)
      const liveKey = testKey('Live').replace('sk_test_', 'sk_live_')
      const live = await connected(w, { key: liveKey, deps: { liveKeys: true } })
      const app = appOn(tx)
      const body = charge('SAME-REF')
      expect((await post(app, test.connectionId, body, sign(KEY, body))).status).toBe(200)
      expect((await post(app, live.connectionId, body, sign(liveKey, body))).status).toBe(200)
      expect((await events(tx, w.org.id)).map((e) => e.mode)).toEqual(['test', 'live'])
    }))

  it('limits an address on its failures only, so Paystack’s own deliveries go on', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const limiter = createRateLimiter(true)
      const app = appOn(tx, limiter)
      // Good deliveries don't count against the address.
      for (let i = 0; i < 3; i++) {
        const b = charge(`OK-${i}`)
        expect((await post(app, connectionId, b, sign(KEY, b))).status).toBe(200)
      }
      for (let i = 0; i < WEBHOOK_LIMITS.perIp; i++) {
        expect((await post(app, connectionId, 'junk', null)).status).toBe(401)
      }
      const b = charge('AFTER-JUNK')
      expect((await post(app, connectionId, b, sign(KEY, b))).status).toBe(429)
    }))

  it('answers 400 to a signed body that isn’t an event, and 413 past 256 KB', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const app = appOn(tx)
      for (const body of ['not json', '[]', '{"data":{}}']) {
        expect((await post(app, connectionId, body, sign(KEY, body))).status).toBe(400)
      }
      const big = charge('BIG', { pad: 'x'.repeat(WEBHOOK_BODY_MAX) })
      expect((await post(app, connectionId, big, sign(KEY, big))).status).toBe(413)
      expect(await events(tx, w.org.id)).toEqual([])
    }))

  it('limits each address and each lineage a minute, with Retry-After', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const body = charge('RL-1')
      // No trusted header in tests: every request counts under the unknown address.
      const byIp = createRateLimiter(true)
      for (let i = 0; i < WEBHOOK_LIMITS.perIp; i++) byIp.hit('wh:ip:unknown', WEBHOOK_LIMITS.perIp)
      const ipLimited = await post(appOn(tx, byIp), connectionId, body, sign(KEY, body))
      expect(ipLimited.status).toBe(429)
      expect(Number(ipLimited.headers.get('retry-after'))).toBeGreaterThan(0)
      const byLineage = createRateLimiter(true)
      for (let i = 0; i < WEBHOOK_LIMITS.perLineage; i++) {
        byLineage.hit(`wh:lineage:${connectionId}`, WEBHOOK_LIMITS.perLineage)
      }
      const app = appOn(tx, byLineage)
      expect((await post(app, connectionId, body, sign(KEY, body))).status).toBe(429)
      expect(await events(tx, w.org.id)).toEqual([])
    }))

  it('verifies against five keys, in well under 50 ms when timed alone', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      for (const tag of ['K2', 'K3', 'K4', 'K5']) await connected(w, { key: testKey(tag) })
      const app = appOn(tx)
      const body = charge('PERF-0')
      // The oldest key is tried last: the worst case.
      await post(app, connectionId, body, sign(KEY, body))
      const times: number[] = []
      for (let i = 1; i <= 10; i++) {
        const b = charge(`PERF-${i}`)
        const started = performance.now()
        expect((await post(app, connectionId, b, sign(KEY, b))).status).toBe(200)
        times.push(performance.now() - started)
      }
      times.sort((a, b) => a - b)
      // Timed only alone (`PERF=1`), as the perf suites are: in the parallel run it measures
      // the queue behind every other file (it took 85 ms there once, under 50 alone).
      if (process.env.PERF === '1') expect(times[Math.floor(times.length / 2)]).toBeLessThan(50)
    }))
})

describe('the webhook’s follow-up (Finance slice 12)', T, () => {
  it('hands a new event to the follow-up after the 200, once, and a repeat not at all', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const handed: { organizationId: string; eventId: string }[] = []
      const app = appOn(tx, createRateLimiter(true), (organizationId, eventId) => {
        handed.push({ organizationId, eventId })
      })
      const body = charge('FOLLOW-1')
      expect((await post(app, connectionId, body, sign(KEY, body))).status).toBe(200)
      // After the response: on the next turn of the event loop.
      expect(handed).toEqual([])
      await new Promise((r) => setImmediate(r))
      const stored = await tx.execute<{ id: string }>(
        sql`select id from provider_events where organization_id = ${w.org.id}`,
      )
      expect(handed).toEqual([{ organizationId: w.org.id, eventId: stored.rows[0]?.id }])
      expect((await post(app, connectionId, body, sign(KEY, body))).status).toBe(200)
      await new Promise((r) => setImmediate(r))
      expect(handed).toHaveLength(1)
    }))

  it('hands nothing over for a refused body', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const handed: string[] = []
      const app = appOn(tx, createRateLimiter(true), (_org, id) => {
        handed.push(id)
      })
      const body = charge('FOLLOW-2')
      expect((await post(app, connectionId, body, sign(testKey('Other'), body))).status).toBe(401)
      await new Promise((r) => setImmediate(r))
      expect(handed).toEqual([])
    }))
})

describe('eventOf', () => {
  it('takes data.reference, else data.id, else the body’s hash', () => {
    expect(eventOf(charge('R-1'))?.reference).toBe('R-1')
    expect(eventOf('{"event":"customeridentification.success","data":{"id":42}}')?.reference).toBe(
      '42',
    )
    expect(eventOf('{"event":"subscription.create","data":{}}')?.reference).toMatch(
      /^[0-9a-f]{64}$/,
    )
    expect(eventOf('{"event":""}')).toBeNull()
  })
})

import { createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { createRateLimiter } from '@/lib/rate-limit'
import { requestScope, runWithRequestScope } from '@/lib/request-scope'
import { discardPending } from '@/modules/finance/paystack/discard'
import {
  connected,
  KEY,
  paystackWorld,
  prepareAs,
  testKey,
} from '@/modules/finance/paystack/paystack.test-world'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { paystackWebhookRoutes, WEBHOOK_BODY_MAX, WEBHOOK_LIMITS } from './webhook'

// Hostile and unusual requests at Paystack's webhook (plan §5 "Webhook", §9).

const T = { timeout: 120_000 }
const PAYSTACK_IP = '52.31.139.75'

const appOn = (db: DbOrTx) =>
  createApp({
    db: db as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    rateLimiter: createRateLimiter(false),
    // Settling is tested in money/; nothing runs behind the test's transaction.
    webhookFollowUp: null,
  })

const sign = (key: string, body: string) => createHmac('sha512', key).update(body).digest('hex')
const charge = (reference: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ event: 'charge.success', data: { reference, ...extra } })

const send = (
  app: ReturnType<typeof paystackWebhookRoutes>,
  ref: string,
  body: string,
  key: string,
  headers: Record<string, string> = {},
) =>
  app.request(`/api/webhooks/paystack/${ref}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-paystack-signature': sign(key, body),
      ...headers,
    },
    body,
  })

async function stored(tx: DbOrTx, organizationId: string) {
  const r = await tx.execute<{ reference: string }>(sql`select reference from provider_events
    where organization_id = ${organizationId} order by received_at, id`)
  return r.rows.map((x) => x.reference)
}

describe('attacks on the Paystack webhook', T, () => {
  it('refuses a signature made with another organization’s key', () =>
    withRollback(async (tx) => {
      const mine = await paystackWorld(tx)
      const theirs = await paystackWorld(tx)
      const { connectionId } = await connected(mine)
      const theirKey = testKey('Theirs')
      await connected(theirs, { key: theirKey })
      const res = await send(appOn(tx), connectionId, charge('A-1'), theirKey)
      expect(res.status).toBe(401)
      expect(await stored(tx, mine.org.id)).toEqual([])
      expect(await stored(tx, theirs.org.id)).toEqual([])
    }))

  it('does not accept one company’s signed event replayed at another’s address', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const victoria = await connected(w)
      const park = await connected(w, {
        key: testKey('Park'),
        entityId: w.parkview.id,
        account: w.access,
      })
      const app = appOn(tx)
      const body = charge('R-1')
      expect((await send(app, victoria.connectionId, body, KEY)).status).toBe(200)
      expect((await send(app, park.connectionId, body, KEY)).status).toBe(401)
      expect(await stored(tx, w.org.id)).toEqual(['R-1'])
    }))

  it('stops accepting a discarded key while the live one on that address still works', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const rotated = testKey('Rotated')
      const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: rotated })
      await discardPending(w.ctx.aisha, pendingId)
      const app = appOn(tx)
      expect((await send(app, connectionId, charge('D-1'), rotated)).status).toBe(401)
      expect((await send(app, connectionId, charge('D-2'), KEY)).status).toBe(200)
      expect(await stored(tx, w.org.id)).toEqual(['D-2'])
    }))

  it('takes an event with a browser’s Origin and cookie headers without reading them', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const res = await send(appOn(tx), connectionId, charge('C-1'), KEY, {
        origin: 'https://evil.example',
        cookie: 'better-auth.session_token=forged',
        'sec-fetch-site': 'cross-site',
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('set-cookie')).toBeNull()
    }))

  it('refuses an oversized body sent in chunks with no length', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const chunk = new TextEncoder().encode('x'.repeat(64 * 1024))
      let sent = 0
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (sent++ > WEBHOOK_BODY_MAX / chunk.length) return c.close()
          c.enqueue(chunk)
        },
      })
      const res = await appOn(tx).request(`/api/webhooks/paystack/${connectionId}`, {
        method: 'POST',
        headers: { 'x-paystack-signature': 'abc' },
        body,
        duplex: 'half',
      } as RequestInit)
      expect(res.status).toBe(413)
    }))

  it('verifies after the organization’s data key has rotated', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      await rotateDataKey(tx, w.org.id, keyring())
      expect((await send(appOn(tx), connectionId, charge('K-1'), KEY)).status).toBe(200)
    }))

  it('keeps a signed event whose text holds a null character', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const body = charge('N-1', { narration: 'pay\u0000ment' })
      // In a savepoint: a failed insert must not poison the test's own transaction.
      await tx.transaction(async (sp) => {
        const res = await send(appOn(sp), connectionId, body, KEY)
        expect(res.status).toBe(200)
      })
    }))

  it('does not let one address’s junk use up the address Paystack delivers to', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const app = paystackWebhookRoutes({ db: tx, rateLimiter: createRateLimiter(true) })
      const from = <T>(ip: string, fn: () => T) =>
        runWithRequestScope({ ...requestScope(), ip }, fn)
      const path = `/api/webhooks/paystack/${connectionId}`
      for (let i = 0; i < WEBHOOK_LIMITS.perLineage; i++) {
        await from('203.0.113.9', () => app.request(path, { method: 'POST', body: 'junk' }))
      }
      const res = await from(PAYSTACK_IP, () => send(app, connectionId, charge('L-1'), KEY))
      expect(res.status).toBe(200)
    }))
})

import { createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { db } from '@/db/client'
import { env } from '@/env'
import { createRateLimiter } from '@/lib/rate-limit'
import { KEY, testKey } from '../paystack.test-world'
import { eventOf, type MoneyWorld, moneyWorld, paystackReceipts } from './money.test-world'

// The webhook to a receipt, in process, as app.ts wires it (plan §1, §9): a signed
// `charge.success` answers 200 and is settled straight after with no sweep. Committed data, as
// the follow-up runs on the app's own connection after the response.

const T = { timeout: 120_000 }

afterEach(() => {
  env.PAYSTACK_LIVE_KEYS = 'off'
})

async function deliver(w: MoneyWorld, v: ReturnType<MoneyWorld['transfer']>, key = KEY) {
  const app = createApp({
    db,
    auth: {} as Auth,
    mailer: w.mailer,
    storage: w.storage,
    rateLimiter: createRateLimiter(false),
    publicRateLimiter: createRateLimiter(false),
    paystack: w.answerBy(v),
  })
  const body = JSON.stringify({
    event: 'charge.success',
    data: {
      id: Number(v.id),
      reference: v.reference,
      amount: Number(v.amountKobo),
      customer: { customer_code: v.customerCode },
    },
  })
  return app.request(`/api/webhooks/paystack/${w.live.account_ref}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-paystack-signature': createHmac('sha512', key).update(body).digest('hex'),
    },
    body,
  })
}

const eventId = async (w: MoneyWorld) =>
  (
    await db.execute<{ id: string }>(
      sql`select id from provider_events where organization_id = ${w.org.id}`,
    )
  ).rows[0]?.id ?? ''

const settled = (w: MoneyWorld, status: string) =>
  vi.waitFor(async () => expect((await eventOf(db, await eventId(w))).status).toBe(status), {
    timeout: 30_000,
  })

const emails = (w: MoneyWorld) => w.mailer.messages.filter((m) => m.tag === 'receipt')

describe('webhook to receipt', T, () => {
  it('receipts and emails without the sweep, and a repeat delivery changes nothing', async () => {
    const w = await db.transaction((tx) => moneyWorld(tx))
    const v = w.transfer('1000.00')
    expect((await deliver(w, v)).status).toBe(200)
    await settled(w, 'verified')
    await vi.waitFor(() => expect(emails(w)).toHaveLength(1), { timeout: 30_000 })
    expect((await deliver(w, v)).status).toBe(200)
    await new Promise((r) => setTimeout(r, 200))
    expect(await paystackReceipts(db, w.org.id)).toHaveLength(1)
    expect(await eventOf(db, await eventId(w))).toMatchObject({ attempts: 1 })
    expect(emails(w)).toHaveLength(1)
  })

  it('ignores a test payment where live keys are on', async () => {
    const w = await db.transaction((tx) => moneyWorld(tx))
    env.PAYSTACK_LIVE_KEYS = 'on'
    expect((await deliver(w, w.transfer('1000.00'))).status).toBe(200)
    await settled(w, 'ignored')
    expect(await paystackReceipts(db, w.org.id)).toEqual([])
  })

  it('stores nothing and settles nothing for a body signed with another key', async () => {
    const w = await db.transaction((tx) => moneyWorld(tx))
    expect((await deliver(w, w.transfer('1000.00'), testKey('Other'))).status).toBe(401)
    expect(await eventId(w)).toBe('')
  })
})

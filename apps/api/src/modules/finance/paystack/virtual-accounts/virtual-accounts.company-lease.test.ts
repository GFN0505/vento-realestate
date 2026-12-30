import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import * as schema from '@/db/schema'
import { env } from '@/env'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { gate } from '@/modules/ledger/catch-up/catch-up.committed.test-world'
import { companiesDue } from './needed'
import { runVirtualAccounts } from './runner'
import { customerOk, dvaOf, noSleep, vaWorld } from './virtual-accounts.test-world'

// One run a company at a time across servers (Finance slice 11 PR 3; decision 0088): two pools
// stand for two API processes. The company lease is one conditional upsert on
// `virtual_account_runners`; a 429 sets `paused_until` there, and every run of the company is
// `paused` until it passes. The rows are committed (each test its own organization).

const T0 = new Date('2027-01-04T09:00:00.000Z')
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const T = { timeout: 120_000 }

/** A second process: its own pool on the same database. */
const otherPool = new Pool({ connectionString: env.DATABASE_URL, max: 2 })
const elsewhere = drizzle({ client: otherPool, schema, casing: 'snake_case' })
afterAll(() => otherPool.end())

async function committed(n: number) {
  return db.transaction(async (tx) => {
    const w = await vaWorld(tx)
    const connectionId = await w.connect()
    const buyers = [w.adaeze, w.chidi]
    for (let i = buyers.length; i < n; i++) {
      buyers.push(await w.buyer(`Lease Buyer ${String.fromCharCode(65 + i)}`))
    }
    await w.openSales(buyers.slice(0, n).map((b) => b.id))
    for (const b of buyers.slice(0, n)) {
      await tx.execute(sql`insert into virtual_accounts (organization_id, entity_id, contact_id,
        connection_id, next_attempt_at)
        values (${w.org.id}, ${w.victoria.id}, ${b.id}, ${connectionId}, ${T0.toISOString()})`)
    }
    return { org: w.org.id, entity: w.victoria.id, fake: w.fake }
  })
}

const runOn = (
  pool: typeof db,
  w: { org: string; entity: string },
  transport: PaystackTransport,
  minutes = 0,
) =>
  runVirtualAccounts(pool, w.org, w.entity, {
    transport,
    sleep: noSleep,
    now: () => at(minutes),
  })

describe('one virtual accounts run a company, across processes', () => {
  it('a second process finds the company busy and calls nothing', T, async () => {
    const w = await committed(2)
    const inCall = gate()
    const release = gate()
    const held: PaystackTransport = {
      kind: 'scripted',
      bind: (key, scope) => {
        const g = w.fake.bind(key, scope)
        return {
          ...g,
          createCustomer: async (input) => {
            inCall.open()
            await release.opened
            return g.createCustomer(input)
          },
        }
      },
    }
    const first = runOn(db, w, held)
    await inCall.opened
    const p = scriptedGateway({})
    expect(await runOn(elsewhere, w, p)).toMatchObject({ outcome: 'busy', assigned: 0 })
    expect(p.calls).toEqual([])
    release.open()
    expect(await first).toMatchObject({ outcome: 'done', assigned: 2 })
    // Released at the end: the next run takes the company at once.
    expect(await runOn(elsewhere, w, w.fake)).toMatchObject({ outcome: 'done', assigned: 0 })
  })

  it('a 429 pauses every process until Paystack’s wait has passed', T, async () => {
    const w = await committed(2)
    const p = scriptedGateway({
      createCustomer: [
        { ok: false, kind: 'limited', status: 429, message: 'Too many requests', retryAfter: 120 },
      ],
    })
    expect(await runOn(db, w, p)).toMatchObject({ outcome: 'paused', deferred: 1 })
    const none = scriptedGateway({})
    expect(await runOn(elsewhere, w, none, 1)).toMatchObject({ outcome: 'paused', assigned: 0 })
    expect(none.calls).toEqual([])
    expect(await companiesDue(elsewhere, w.org, at(1))).toEqual([])
    // After the two minutes, either process carries on.
    const later = scriptedGateway({
      createCustomer: [customerOk('01'), customerOk('02')],
      listDedicatedAccounts: [paystackOk([])],
      createDedicatedAccount: [paystackOk(dvaOf('01')), paystackOk(dvaOf('02'))],
    })
    expect(await companiesDue(elsewhere, w.org, at(3))).toEqual([w.entity])
    expect(await runOn(elsewhere, w, later, 3)).toMatchObject({ outcome: 'done', assigned: 2 })
  })

  it('a 5xx pauses the company for the row’s back-off, five minutes at most', T, async () => {
    const w = await committed(1)
    const p = scriptedGateway({ createCustomer: [paystackFailure('unavailable', 503)] })
    expect(await runOn(db, w, p)).toMatchObject({ outcome: 'paused' })
    const r = await db.execute<{ paused_until: string }>(sql`
      select paused_until::text from virtual_account_runners where organization_id = ${w.org}`)
    expect(new Date(r.rows[0]?.paused_until ?? '').getTime()).toBe(at(1).getTime())
  })
})

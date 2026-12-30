import { preparePaystackInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { createFakeTransport } from '@/integrations/paystack/fake'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { gate, pidOf } from '@/modules/ledger/catch-up/catch-up.committed.test-world'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { integrationSecretHash, openIntegrationSecret } from '@/pii/integration-secrets'
import { activeDataKey, keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { contextFor, createMember } from '@/test/factories'
import { disconnectPaystack } from './disconnect'
import {
  acceptingGateway,
  approve,
  connected,
  connections,
  depsOf,
  gatewaysOf,
  KEY,
  paystackWorld,
  prepareAs,
  testKey,
  WHY,
} from './paystack.test-world'
import { preparePaystack } from './prepare'
import { changeSettlement, requestConnection } from './request'

// Sealing a Paystack key against a data-key rotation, on real connections (PR 1 review, plan §2
// rule 3): prepare takes the organization's KYC-ids lock before it hashes, checks and seals, as
// rotation does, so a key tested during a rotation waits and is sealed and hashed under the key
// the rotation leaves active, never under the one it retires.

const T = { timeout: 120_000 }

/** Waits until some backend is blocked by `holder` (10 s at most). */
async function blockedBy(holder: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute(sql`select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and ${holder}::int = any(pg_blocking_pids(pid))`)
    if (rows.length) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

describe('a Paystack key tested during a data-key rotation', () => {
  it('waits for the rotation, then seals and hashes under the new key', T, async () => {
    const w = await db.transaction((tx) => paystackWorld(tx))
    const ctx = await contextFor(db, w.aisha.user, w.org)
    const ring = keyring()
    // A key exists before the rotation starts, so the rotation has one to retire.
    const retiring = await activeDataKey(db, w.org.id, ring)
    const held = gate()
    const release = gate()
    let holder = 0
    const rotation = db.transaction(async (t) => {
      holder = await pidOf(t)
      await rotateDataKey(t, w.org.id, ring)
      held.open()
      await release.opened
    })
    await held.opened
    const input = preparePaystackInput.parse({
      entityId: w.victoria.id,
      secretKey: KEY,
      settlementAccountId: w.wema,
    })
    let sealed = false
    const prepared = preparePaystack(ctx, input, depsOf(acceptingGateway())).then((r) => {
      sealed = true
      return r
    })
    await blockedBy(holder)
    expect(sealed).toBe(false)
    release.open()
    await rotation
    const out = await prepared
    const active = await activeDataKey(db, w.org.id, ring)
    expect(active.id).not.toBe(retiring.id)
    const [row] = await connections(db, w.org.id)
    expect(row).toMatchObject({ id: out.pendingId, secret_key_key_id: active.id })
    expect(row?.secret_key_hash?.equals(await integrationSecretHash(db, w.org.id, KEY))).toBe(true)
    if (!row?.secret_key_ciphertext || !row.secret_key_key_id) throw new Error('no sealed key')
    const ref = {
      organizationId: w.org.id,
      connectionId: out.pendingId,
      field: 'secret_key' as const,
    }
    const stored = { ciphertext: row.secret_key_ciphertext, keyId: row.secret_key_key_id }
    expect(await openIntegrationSecret(db, ref, stored)).toBe(KEY)
  })
})

/** The fake Paystack, holding every key check until `n` of them have arrived. */
function together(n: number): PaystackTransport {
  const fake = createFakeTransport()
  const all = gate()
  let seen = 0
  return {
    kind: fake.kind,
    bind(key, o) {
      const g = fake.bind(key, o)
      return {
        ...g,
        providers: () => g.providers(),
        checkKey: async () => {
          seen += 1
          if (seen >= n) all.open()
          await all.opened
          return g.checkKey()
        },
      }
    },
  }
}

const committed = async () => {
  const w = await db.transaction((tx) => paystackWorld(tx))
  // Committed contexts: the world's own were made inside the setup transaction.
  const ctx = {
    aisha: await contextFor(db, w.aisha.user, w.org),
    owner: await contextFor(db, w.org.owner, w.org),
  }
  return { ...w, ctx }
}

const live = async (organizationId: string) =>
  (await connections(db, organizationId)).filter((r) => r.status === 'live')

describe('two people at once', () => {
  it('lets only one of two companies take the same key', T, async () => {
    const w = await committed()
    const transport = together(2)
    const outcomes = await Promise.allSettled([
      prepareAs(w.ctx.aisha, w, { transport }),
      prepareAs(w.ctx.aisha, w, { transport, entityId: w.parkview.id, account: w.access }),
    ])
    expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected'])
    const lost = outcomes.find((o) => o.status === 'rejected')
    expect(lost?.reason).toMatchObject({ code: 'CONFLICT', data: { reason: 'key_in_use' } })
    expect(await connections(db, w.org.id)).toHaveLength(1)
  })

  it('leaves one pending row when one company is tested twice at once', T, async () => {
    const w = await committed()
    const transport = together(2)
    await Promise.all([
      prepareAs(w.ctx.aisha, w, { transport, key: testKey('One') }),
      prepareAs(w.ctx.aisha, w, { transport, key: testKey('Two') }),
    ])
    const rows = await connections(db, w.org.id)
    expect(rows.map((r) => r.status).sort()).toEqual(['cancelled', 'pending'])
  })

  it('runs one approval when two owners approve at once', T, async () => {
    const w = await committed()
    const made = await db.transaction((tx) => createMember(tx, w.org, { role: 'owner' }))
    const ngozi = await contextFor(db, made.user, w.org)
    const { pendingId } = await prepareAs(w.ctx.aisha, w)
    const sent = await requestConnection(w.ctx.aisha, { pendingId, reason: WHY })
    if (sent.status !== 'waiting') throw new Error('expected waiting')
    const outcomes = await Promise.allSettled([
      approve(w.ctx.owner, sent.requestId),
      approve(ngozi, sent.requestId),
    ])
    expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await gatewaysOf(db, w.org.id, w.victoria.id)).toHaveLength(1)
    expect(await live(w.org.id)).toHaveLength(1)
  })

  it('serialises approving a settlement change against disconnecting', T, async () => {
    for (let i = 0; i < 4; i++) {
      const w = await committed()
      const { connectionId } = await connected(w)
      const gtb = await db.transaction((tx) =>
        bankAccount(tx, w.org, w.victoria.id, { bankName: 'GTBank', number: '0011223344' }),
      )
      const asked = await changeSettlement(w.ctx.aisha, {
        connectionId,
        settlementAccountId: gtb,
        version: 1,
        reason: WHY,
      })
      if (asked.status !== 'waiting') throw new Error('expected waiting')
      const run = [
        () => approve(w.ctx.owner, asked.requestId),
        () => disconnectPaystack(w.ctx.aisha, { connectionId, version: 1 }),
      ]
      if (i % 2) run.reverse()
      const outcomes = await Promise.allSettled(run.map((f) => f()))
      // One wins; the other is told, never a deadlock or a half-applied change.
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
      const lost = outcomes.find((o) => o.status === 'rejected')
      expect(lost?.reason).toMatchObject({ code: 'CONFLICT' })
    }
  })

  it('serialises approving a key change against disconnecting the old one', T, async () => {
    for (let i = 0; i < 4; i++) {
      const w = await committed()
      const { connectionId } = await connected(w)
      const next = await prepareAs(w.ctx.aisha, w, { key: testKey('Next') })
      const sent = await requestConnection(w.ctx.aisha, { pendingId: next.pendingId, reason: WHY })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      const run = [
        () => approve(w.ctx.owner, sent.requestId),
        () => disconnectPaystack(w.ctx.aisha, { connectionId, version: 1 }),
      ]
      if (i % 2) run.reverse()
      const outcomes = await Promise.allSettled(run.map((f) => f()))
      for (const o of outcomes) {
        if (o.status === 'rejected') expect(o.reason).toMatchObject({ code: 'CONFLICT' })
      }
      expect((await live(w.org.id)).map((r) => r.id)).toEqual([next.pendingId])
      expect(await gatewaysOf(db, w.org.id, w.victoria.id)).toHaveLength(1)
    }
  })
})

describe('a data-key rotation started while a key is being sealed', () => {
  it('waits, then re-seals and re-hashes the new row', T, async () => {
    const w = await committed()
    const ring = keyring()
    const retiring = await activeDataKey(db, w.org.id, ring)
    const held = gate()
    const release = gate()
    let holder = 0
    // Holds prepare inside its transaction, after it has taken the KYC-ids lock.
    const blocker = db.transaction(async (t) => {
      holder = await pidOf(t)
      await t.execute(sql`select 1 from collection_accounts where id = ${w.wema} for update`)
      held.open()
      await release.opened
    })
    await held.opened
    const preparing = prepareAs(w.ctx.aisha, w)
    await blockedBy(holder)
    let rotator = 0
    const rotating = db.transaction(async (t) => {
      rotator = await pidOf(t)
      return rotateDataKey(t, w.org.id, ring)
    })
    for (let i = 0; i < 500; i++) {
      const { rows } = await db.execute(sql`select 1 from pg_stat_activity
        where pid = ${rotator} and wait_event_type = 'Lock'`)
      if (rows.length) break
      await new Promise((r) => setTimeout(r, 20))
    }
    release.open()
    await blocker
    const out = await preparing
    expect(await rotating).toMatchObject({ integrationSecrets: 1 })
    const active = await activeDataKey(db, w.org.id, ring)
    expect(active.id).not.toBe(retiring.id)
    const [row] = await connections(db, w.org.id)
    expect(row).toMatchObject({ id: out.pendingId, secret_key_key_id: active.id })
    expect(row?.secret_key_hash?.equals(await integrationSecretHash(db, w.org.id, KEY))).toBe(true)
  })
})

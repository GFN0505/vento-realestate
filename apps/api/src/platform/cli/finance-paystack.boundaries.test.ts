import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { cancelUnsent } from '@/modules/finance/paystack/discard'
import {
  connections,
  paystackWorld,
  prepareAs,
  testKey,
  WHY,
} from '@/modules/finance/paystack/paystack.test-world'
import { requestConnection } from '@/modules/finance/paystack/request'
import {
  vasOf,
  vaWorld,
} from '@/modules/finance/paystack/virtual-accounts/virtual-accounts.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { memoryIo } from './io'
import { runCommand } from './run'

// `finance paystack-sweep`: safe to run again, the 24-hour line, the feature switch.

async function sweep(db: DbOrTx, paystack: PaystackTransport, now = new Date()) {
  const code = await runCommand('finance', ['paystack-sweep'], {
    db,
    io: memoryIo([]),
    operator: 'cron@api-1',
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    paystack,
    now: () => now,
    scheduled: true,
  })
  expect(code).toBe(0)
}

/** The fake, noting the calls made for one organization (other rows may be in the database). */
function watching(fake: PaystackTransport, organizationId: string) {
  const calls: string[] = []
  const transport: PaystackTransport = {
    kind: 'scripted',
    bind: (key, scope) => {
      const g = fake.bind(key, scope)
      if (scope?.organizationId !== organizationId) return g
      return {
        ...g,
        createCustomer: (i) => {
          calls.push('createCustomer')
          return g.createCustomer(i)
        },
        createDedicatedAccount: (i) => {
          calls.push('createDedicatedAccount')
          return g.createDedicatedAccount(i)
        },
      }
    },
  }
  return { calls, transport }
}

/** Sets `created_at`, which 0121 otherwise keeps fixed. */
async function preparedAt(tx: DbOrTx, id: string, iso: string) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update paystack_connections set created_at = ${iso}::timestamptz
    where id = ${id}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('finance paystack-sweep, run again and at its limits', { timeout: 120_000 }, () => {
  it('does nothing more on a second run', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      await w.sell('C-02', w.chidi.id)
      await w.connect()
      const p = watching(w.fake, w.org.id)
      await sweep(tx, p.transport)
      const after = await vasOf(tx, w.org.id)
      expect(after.map((r) => r.status)).toEqual(['active', 'active'])
      await sweep(tx, p.transport)
      expect(await vasOf(tx, w.org.id)).toEqual(after)
      expect(p.calls).toHaveLength(4)
    }))

  it('queues and calls nothing for an organization without Paystack', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      await w.connect()
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const p = watching(w.fake, w.org.id)
      await sweep(tx, p.transport)
      expect(await vasOf(tx, w.org.id)).toEqual([])
      expect(p.calls).toEqual([])
    }))

  it('keeps an unsent key 1 ms short of 24 hours and wipes it at exactly 24 hours', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: testKey('Exact') })
      await preparedAt(tx, pendingId, '2020-03-01T10:00:00.000Z')
      await cancelUnsent(tx, new Date('2020-03-02T09:59:59.999Z'))
      expect((await connections(tx, w.org.id))[0]?.status).toBe('pending')
      await cancelUnsent(tx, new Date('2020-03-02T10:00:00.000Z'))
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        status: 'cancelled',
        secret_key_ciphertext: null,
      })
    }))

  it('never cancels a connection already sent for approval, however old', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: testKey('Sent') })
      const sent = await requestConnection(w.ctx.aisha, { pendingId, reason: WHY })
      expect(sent.status).toBe('waiting')
      await preparedAt(tx, pendingId, '2020-03-01T10:00:00.000Z')
      await cancelUnsent(tx, new Date('2020-04-01T10:00:00.000Z'))
      expect((await connections(tx, w.org.id))[0]?.status).toBe('pending')
    }))
})

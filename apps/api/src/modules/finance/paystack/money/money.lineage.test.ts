import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  paystackFailure,
  paystackOk,
  type ScriptedGateway,
  scriptedGateway,
} from '@/integrations/paystack/scripted'
import { withRollback } from '@/test/db'
import { disconnectPaystack } from '../disconnect'
import { connections, depsOf, KEY, TEST_BANK, testKey } from '../paystack.test-world'
import { preparePaystack } from '../prepare'
import { processEvent } from './events'
import { lineageKey } from './lineage'
import { eventOf, type MoneyWorld, moneyWorld, paystackReceipts } from './money.test-world'

// Which key verifies and which gateway receives (plan §2 rule 3, decision 0087): the lineage's
// live connection, else its newest replaced or disconnected one; never a pending key, never
// another Paystack account's.

const T = { timeout: 120_000 }

const keysUsed = (p: ScriptedGateway) =>
  p.calls.filter((c) => c.method === 'verifyTransaction').map((c) => c.secretKey)

async function settleOne(w: MoneyWorld) {
  const v = w.transfer('1000.00')
  const id = await w.store(v)
  const p = w.answer(v)
  expect(await processEvent(w.deps(p), w.org.id, id)).toBe('verified')
  return p
}

async function disconnect(w: MoneyWorld) {
  const live = (await connections(w.tx, w.org.id)).find((c) => c.status === 'live')
  if (!live) throw new Error('not live')
  await disconnectPaystack(w.ctx.tunde, { connectionId: live.id, version: live.version })
}

const world = async (tx: Parameters<typeof moneyWorld>[0]) => ({ ...(await moneyWorld(tx)), tx })

describe('the key that verifies', T, () => {
  it('is the live one after a rotation, for an event the old key signed', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('1000.00')
      const id = await w.store(v)
      await w.connect({ key: testKey('Rotated') })
      const p = w.answer(v)
      expect(await processEvent(w.deps(p), w.org.id, id)).toBe('verified')
      expect(keysUsed(p)).toEqual([testKey('Rotated')])
      const [r] = await paystackReceipts(tx, w.org.id)
      expect(r?.collection_account_id).toBe(w.live.gateway_account_id)
      const t = await tx.execute<{ connection_id: string }>(
        sql`select connection_id from paystack_transactions where organization_id = ${w.org.id}`,
      )
      expect(t.rows[0]?.connection_id).not.toBe(w.live.id)
    }))

  it('stays the live one while a newer key is only tested, not approved', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await preparePaystack(
        w.ctx.tunde,
        { entityId: w.victoria.id, secretKey: testKey('Untried'), settlementAccountId: w.wema },
        depsOf(w.fake),
      )
      expect(keysUsed(await settleOne(w))).toEqual([KEY])
    }))

  it('is the disconnected one when no connection is live', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await disconnect(w)
      expect(keysUsed(await settleOne(w))).toEqual([KEY])
      const [r] = await paystackReceipts(tx, w.org.id)
      expect(r?.collection_account_id).toBe(w.live.gateway_account_id)
    }))

  it('is the newest replaced or disconnected one after a rotation then a disconnect', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.connect({ key: testKey('Rotated') })
      await disconnect(w)
      // Both rows share now() inside one transaction: the ids (v7) keep their order.
      expect(keysUsed(await settleOne(w))).toEqual([testKey('Rotated')])
    }))

  it('flags nothing when a key that is no longer live is refused; the event backs off', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await disconnect(w)
      const id = await w.store(w.transfer('1000.00'))
      const p = scriptedGateway({ verifyTransaction: [paystackFailure('rejected', 401)] })
      expect(await processEvent(w.deps(p), w.org.id, id)).toBe('failed')
      const flags = await tx.execute(sql`select 1 from paystack_connections
        where organization_id = ${w.org.id} and flag is not null`)
      expect(flags.rows).toEqual([])
      expect(await eventOf(tx, id)).toMatchObject({ status: 'failed', error: 'rejected' })
    }))

  it('keeps an old Paystack account’s money on its own key and gateway after a switch', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('1000.00')
      const id = await w.store(v)
      // The new key can't read the company's virtual account: a different Paystack account.
      await w.connect({
        key: testKey('Other'),
        transport: scriptedGateway({
          checkKey: [paystackOk({ currencies: ['NGN'] })],
          providers: [paystackOk([TEST_BANK])],
          fetchDedicatedAccount: [paystackFailure('not_found', 404)],
        }),
      })
      const now = (await connections(tx, w.org.id)).find((c) => c.status === 'live')
      expect(now?.account_ref).not.toBe(w.live.account_ref)
      expect(now?.gateway_account_id).not.toBe(w.live.gateway_account_id)
      const p = w.answer(v)
      expect(await processEvent(w.deps(p), w.org.id, id)).toBe('verified')
      expect(keysUsed(p)).toEqual([KEY])
      const [r] = await paystackReceipts(tx, w.org.id)
      expect(r?.collection_account_id).toBe(w.live.gateway_account_id)
    }))

  it('is nobody’s for a lineage of another organization or mode', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await world(tx)
      expect(await lineageKey(tx, { ...w.lineage, organizationId: other.org.id })).toBeNull()
      expect(await lineageKey(tx, { ...w.lineage, entityId: other.victoria.id })).toBeNull()
      expect(await lineageKey(tx, { ...w.lineage, mode: 'live' })).toBeNull()
    }))
})

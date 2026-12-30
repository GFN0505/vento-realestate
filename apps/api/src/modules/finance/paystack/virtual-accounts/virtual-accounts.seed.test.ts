import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { testKey } from '../paystack.test-world'
import { vasOf, vaWorld } from './virtual-accounts.test-world'

// Who gets a virtual account (plan §2 rule 9; decision 0088): buyers with an offered or active
// naira sale in a company whose connection is live with virtual accounts available, once each.

describe('seeding buyers who need a virtual account', { timeout: 120_000 }, () => {
  it('queues each buyer with an open naira sale once, and nothing on a second run', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      await w.sell('A-03', w.adaeze.id)
      await w.sell('C-02', w.chidi.id)
      await w.connect()
      expect(await w.seed()).toEqual({ inserted: 2, requeued: 0 })
      expect(await w.seed()).toEqual({ inserted: 0, requeued: 0 })
      const rows = await vasOf(tx, w.org.id)
      expect(rows.map((r) => r.status)).toEqual(['pending', 'pending'])
      expect(new Set(rows.map((r) => r.contact_id))).toEqual(new Set([w.adaeze.id, w.chidi.id]))
    }))

  it('leaves out buyers whose sales are all in foreign currency', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.chidi.id, { fx: { rate: '2000.00' } })
      await w.connect()
      expect(await w.seed()).toEqual({ inserted: 0, requeued: 0 })
    }))

  it('leaves out ended sales', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const sale = await w.sell('A-02', w.adaeze.id)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set status = 'cancelled' where id = ${sale}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.connect()
      expect((await w.seed()).inserted).toBe(0)
    }))

  it('queues nobody in a company without a live connection, or without virtual accounts', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      expect((await w.seed()).inserted).toBe(0)
      await w.connect({ key: testKey('novas') })
      expect((await w.seed()).inserted).toBe(0)
    }))

  it('queues nobody once the connection is disconnected', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      const id = await w.connect()
      await tx.execute(sql`update paystack_connections set status = 'disconnected',
        ended_at = now() where id = ${id}`)
      expect((await w.seed()).inserted).toBe(0)
    }))

  it('re-queues a buyer once the missing phone is added, and not before', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      const chika = await w.buyer('Chika Obi', { phone: null })
      await w.sell('A-02', chika.id)
      await w.connect()
      await w.seed()
      await w.run()
      expect((await vasOf(tx, w.org.id))[0]).toMatchObject({
        status: 'failed',
        failure: 'missing_phone',
      })
      expect((await w.seed()).requeued).toBe(0)
      await tx.execute(sql`update contacts set phone = '+2348031112222' where id = ${chika.id}`)
      expect((await w.seed()).requeued).toBe(1)
      expect((await vasOf(tx, w.org.id))[0]).toMatchObject({ status: 'pending', failure: null })
    }))
})

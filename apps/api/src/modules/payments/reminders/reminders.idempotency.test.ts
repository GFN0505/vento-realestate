import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { paymentReminders } from '@/db/schema'
import type { EmailMessage, SendResult } from '@/email/mailer'
import { createMemoryTransport } from '@/email/transports/memory'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { at, remindersWorld } from './reminders.test-world'
import { runReminders } from './run'

// At most once (decision 0052): a reminder is committed before its email goes, so a crash leaves
// it `sending` and the next run marks it `unknown` without sending again; a transient failure is
// retried up to 3 attempts the same day, a refused one never; two runs at once send one email a
// sale.

const ADAEZE = 'adaeze.okonkwo@example.com'

describe('reminders: at most once', { timeout: 30_000 }, () => {
  it('marks a send that never reported back unknown, and never sends it again', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      // A run that crashes after its commit: the provider never answers.
      let calledProvider = () => {}
      const reached = new Promise<void>((r) => {
        calledProvider = r
      })
      const hung = {
        send: () => new Promise<SendResult>(() => {}),
        sendBatch: (_: readonly EmailMessage[]) => {
          calledProvider()
          return new Promise<SendResult[]>(() => {})
        },
      }
      void runReminders(tx, hung, () => at(TODAY))
      await reached
      expect((await w.reminders(sale.id))[0]?.status).toBe('sending')
      // 20 minutes later (the row's clock moved back; replica role skips the guard).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(paymentReminders)
        .set({ updatedAt: sql`now() - interval '20 minutes'` })
        .where(eq(paymentReminders.subscriptionId, sale.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.run()
      await w.run(w.day(1))
      expect((await w.reminders(sale.id)).map((r) => r.status)).toEqual(['unknown'])
      expect(w.mailer.messages).toEqual([])
    }))

  it('retries a transient failure the same day, up to 3 attempts in all', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      w.mailer.failNext('transient', 3)
      expect(await w.run()).toMatchObject({ sent: 0, failed: 1, retried: 0 })
      expect(await w.run()).toMatchObject({ failed: 1, retried: 1 })
      expect(await w.run()).toMatchObject({ failed: 1, retried: 1 })
      expect(await w.run()).toMatchObject({ sent: 0, failed: 0, retried: 0 })
      expect(await w.reminders(sale.id)).toMatchObject([
        { status: 'failed', failure: 'transient', attempts: 3 },
      ])
      expect(w.mailer.messages).toEqual([])
    }))

  it('sends on the retry once the provider recovers', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      w.mailer.failNext('transient')
      await w.run()
      expect(await w.run()).toMatchObject({ sent: 1, retried: 1 })
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'sent', attempts: 2 }])
      expect(w.inbox(ADAEZE)).toHaveLength(1)
    }))

  it('never retries a refused address, or after a payment lands', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const refused = await w.activeSale('A-02', { dueOn: TODAY })
      const paying = await w.activeSale('A-03', { dueOn: TODAY })
      await w.turnOn()
      w.mailer.failNext('rejected')
      w.mailer.failNext('transient')
      await w.run()
      await w.record(w.tunde.user, paying.id, '1000.00', { email: false, reference: 'PART-1' })
      expect(await w.run()).toMatchObject({ retried: 0 })
      expect((await w.reminders(refused.id))[0]).toMatchObject({ failure: 'rejected' })
      expect((await w.reminders(paying.id))[0]).toMatchObject({ failure: 'transient' })
    }))

  it('records a send the environment may not make (skipped) as failed, not retried', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      const staging = {
        send: async (): Promise<SendResult> => ({ status: 'skipped' }),
        sendBatch: async (m: readonly EmailMessage[]): Promise<SendResult[]> =>
          m.map(() => ({ status: 'skipped' })),
      }
      await runReminders(tx, staging, () => at(TODAY))
      await w.run()
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'failed', failure: 'skipped' }])
      expect(w.mailer.messages).toEqual([])
    }))
})

describe('reminders: two runs at once', { timeout: 60_000 }, () => {
  it('sends one email a sale, without a deadlock', async () => {
    const { w, sales } = await db.transaction(async (tx) => {
      const w = await remindersWorld(tx)
      const sales = [
        await w.activeSale('A-02', { dueOn: TODAY }),
        await w.activeSale('A-03', { dueOn: TODAY }),
        await w.activeSale('C-01', { dueOn: TODAY }),
      ]
      await w.turnOn()
      return { w, sales }
    })
    const one = createMemoryTransport()
    const two = createMemoryTransport()
    const results = await Promise.allSettled([
      runReminders(db, one, () => at(TODAY)),
      runReminders(db, two, () => at(TODAY)),
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect([...one.to(ADAEZE), ...two.to(ADAEZE)]).toHaveLength(sales.length)
    const rows = await db
      .select({ status: paymentReminders.status })
      .from(paymentReminders)
      .where(and(eq(paymentReminders.organizationId, w.org.id)))
    expect(rows.map((r) => r.status)).toEqual(['sent', 'sent', 'sent'])
  })
})

import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { paymentReminders, paymentSettings } from '@/db/schema'
import type { EmailMessage, SendResult } from '@/email/mailer'
import { createMemoryTransport } from '@/email/transports/memory'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { deliver } from './deliver'
import { at, inLagosAt, remindersWorld } from './reminders.test-world'
import { runReminders } from './run'

// At most once (decision 0052): a reminder is committed before its email goes, so a crash leaves
// it `sending` and the next run marks it `unknown` without sending again; a transient failure is
// retried up to 3 attempts the same day, a refused one never; two runs at once send one email a
// sale.

const ADAEZE = 'adaeze.okonkwo@example.com'

describe('reminders: at most once', { timeout: 30_000 }, () => {
  inLagosAt()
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
      void runReminders(tx, hung, () => at(TODAY), { organizationId: w.org.id })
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
      w.mailer.failNext('transient', 3, 503)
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
      w.mailer.failNext('transient', 1, 503)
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
      w.mailer.failNext('rejected', 1, 422)
      w.mailer.failNext('transient', 1, 503)
      await w.run()
      await w.record(w.tunde.user, paying.id, '1000.00', { email: false, reference: 'PART-1' })
      expect(await w.run()).toMatchObject({ retried: 0 })
      expect((await w.reminders(refused.id))[0]).toMatchObject({ failure: 'rejected' })
      expect((await w.reminders(paying.id))[0]).toMatchObject({ failure: 'transient' })
    }))

  it('marks a batch the provider threw on unknown, and never sends it again', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      const broken = {
        send: async (): Promise<SendResult> => ({ status: 'sent', messageId: 'x' }),
        sendBatch: (_: readonly EmailMessage[]): Promise<SendResult[]> =>
          Promise.reject(new Error('socket hang up')),
      }
      const out = await runReminders(tx, broken, () => at(TODAY), { organizationId: w.org.id })
      expect(out).toMatchObject({ organizations: [{ sent: 0, failed: 0, unknown: 1 }] })
      expect(await w.run()).toMatchObject({ sent: 0, retried: 0 })
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'unknown', attempts: 1 }])
      expect(w.mailer.messages).toEqual([])
    }))

  it('treats a transient failure with no answer from the provider as unknown (maybe sent)', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      w.mailer.failNext('transient')
      expect(await w.run()).toMatchObject({ sent: 0, failed: 0, unknown: 1 })
      expect(await w.run()).toMatchObject({ retried: 0 })
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'unknown', failure: null }])
    }))

  it('marks a reminder whose message can’t be built failed, never leaving it sending', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.client(w.grace.user).client.sales.reminders.send({
        subscriptionIds: [sale.id],
        requestKey: crypto.randomUUID(),
      })
      const [r] = await w.reminders(sale.id)
      if (!r) throw new Error('no reminder')
      // The same reminder again with facts no message can be made of (no rows at all).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(paymentReminders)
        .set({ status: 'sending' })
        .where(eq(paymentReminders.id, r.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      const out = await deliver(
        tx,
        w.mailer,
        [
          {
            reminderId: r.id,
            subscriptionId: sale.id,
            organizationId: w.org.id,
            entityId: r.entityId,
            sentOn: TODAY,
            facts: { ...r.facts, rows: null as never },
            buyerName: 'Adaeze Okonkwo',
            buyerKind: 'individual',
            email: ADAEZE,
            organizationName: w.org.name,
          },
        ],
        new Map(),
      )
      expect(out).toEqual({ sent: 0, failed: 1, unknown: 0 })
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'failed', failure: 'config' }])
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
      await runReminders(tx, staging, () => at(TODAY), { organizationId: w.org.id })
      await w.run()
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'failed', failure: 'skipped' }])
      expect(w.mailer.messages).toEqual([])
    }))
})

describe('reminders: two runs at once', { timeout: 60_000 }, () => {
  // Committed (two connections must see it), so it touches only its own organization's rows and
  // turns its switch off however it ends: other test files share this database.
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
    const scope = { organizationId: w.org.id }
    try {
      const results = await Promise.allSettled([
        runReminders(db, one, () => at(TODAY), scope),
        runReminders(db, two, () => at(TODAY), scope),
      ])
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
      expect([...one.to(ADAEZE), ...two.to(ADAEZE)]).toHaveLength(sales.length)
      const rows = await db
        .select({ status: paymentReminders.status })
        .from(paymentReminders)
        .where(and(eq(paymentReminders.organizationId, w.org.id)))
      expect(rows.map((r) => r.status)).toEqual(['sent', 'sent', 'sent'])
    } finally {
      await db
        .update(paymentSettings)
        .set({ remindersOn: false })
        .where(eq(paymentSettings.organizationId, w.org.id))
    }
  })
})

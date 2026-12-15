import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { paymentReminderRequests, paymentReminderRows, paymentReminders } from '@/db/schema'
import { isForeignKeyViolation, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { onDay, remindersWorld } from './reminders.test-world'

// 0080 and 0081 (Sales slice 7 plan §3): one reminder a sale a Lagos day, each row and stage once,
// to the sale's own buyer while it is active; only the status moves (sending → sent, failed or
// unknown; failed → sending on its own day, up to 3 attempts); never deleted or truncated.

/** A write in a savepoint, returning what it threw. */
function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

async function world(tx: DbOrTx) {
  const w = await remindersWorld(tx)
  const sale = await w.activeSale('A-02', { dueOn: TODAY })
  const values = {
    organizationId: w.org.id,
    entityId: w.victoria.id,
    subscriptionId: sale.id,
    contactId: w.adaeze.id,
    kind: 'automatic' as const,
    sentOn: TODAY,
    facts: {} as never,
  }
  const insert = (db: DbOrTx, o: Partial<typeof paymentReminders.$inferInsert> = {}) =>
    db
      .insert(paymentReminders)
      .values({ ...values, ...o })
      .returning({ id: paymentReminders.id })
  return { ...w, sale, insert }
}

describe('reminder guards', { timeout: 30_000 }, () => {
  it('refuses a reminder for a sale that isn’t active, or to someone else', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const offered = await w.offer('A-03', w.adaeze.id)
      expect(
        isGuardViolation(
          await refused(tx, (t) => w.insert(t, { subscriptionId: offered })),
          'payment_reminders_flow',
        ),
      ).toBe(true)
      expect(
        isGuardViolation(
          await refused(tx, (t) => w.insert(t, { contactId: w.chidi.id })),
          'payment_reminders_flow',
        ),
      ).toBe(true)
      expect(
        isGuardViolation(
          await refused(tx, (t) => w.insert(t, { status: 'sent' })),
          'payment_reminders_flow',
        ),
      ).toBe(true)
    }))

  it('records a reminder only on today’s Lagos date', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const sentOn of [w.day(-1), w.day(1)]) {
        expect(
          isGuardViolation(
            await refused(tx, (t) => w.insert(t, { sentOn })),
            'payment_reminders_flow',
          ),
        ).toBe(true)
      }
      expect(await w.insert(tx)).toHaveLength(1)
    }))

  it('refuses retrying a failed reminder on another Lagos day', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const [r] = await w.insert(tx)
      await tx
        .update(paymentReminders)
        .set({ status: 'failed', failure: 'transient' })
        .where(eq(paymentReminders.id, r?.id ?? ''))
      const e = await onDay(tx, w.day(1), () =>
        refused(tx, (t) =>
          t
            .update(paymentReminders)
            .set({ status: 'sending', failure: null, attempts: 2 })
            .where(eq(paymentReminders.id, r?.id ?? '')),
        ),
      )
      expect(isGuardViolation(e, 'payment_reminders_flow')).toBe(true)
    }))

  it('keeps a request key’s record as answered', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.insert(paymentReminderRequests).values({
        organizationId: w.org.id,
        userId: w.grace.user.id,
        requestKey: randomUUID(),
        subscriptionIds: [w.sale.id],
        reminderIds: [],
        skipped: [],
      })
      const where = eq(paymentReminderRequests.organizationId, w.org.id)
      for (const write of [
        (t: DbOrTx) => t.update(paymentReminderRequests).set({ reminderIds: [] }).where(where),
        (t: DbOrTx) => t.delete(paymentReminderRequests).where(where),
      ]) {
        expect(isGuardViolation(await refused(tx, write), 'payment_reminder_requests_kept')).toBe(
          true,
        )
      }
    }))

  it('refuses a second reminder for the same sale and day', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.insert(tx)
      const e = await refused(tx, (t) =>
        w.insert(t, { kind: 'manual', sentByUserId: w.grace.user.id }),
      )
      expect(isUniqueViolation(e, 'payment_reminders_one_a_day')).toBe(true)
    }))

  it('moves only sending → sent, failed or unknown, and failed → sending once more', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const [r] = await w.insert(tx)
      const id = r?.id ?? ''
      const set = (t: DbOrTx, v: Partial<typeof paymentReminders.$inferInsert>) =>
        t.update(paymentReminders).set(v).where(eq(paymentReminders.id, id))
      await set(tx, { status: 'failed', failure: 'transient' })
      // Skipping an attempt, or changing what it said, is refused.
      for (const v of [
        { status: 'sending' as const, failure: null, attempts: 3 },
        { facts: { changed: true } as never },
        { sentOn: '2027-01-01' },
      ]) {
        expect(
          isGuardViolation(await refused(tx, (t) => set(t, v)), 'payment_reminders_flow'),
        ).toBe(true)
      }
      await set(tx, { status: 'sending', failure: null, attempts: 2 })
      await set(tx, { status: 'sent' })
      expect(
        isGuardViolation(
          await refused(tx, (t) => set(t, { status: 'sending', attempts: 3 })),
          'payment_reminders_flow',
        ),
      ).toBe(true)
      expect(
        isGuardViolation(
          await refused(tx, (t) => t.delete(paymentReminders).where(eq(paymentReminders.id, id))),
          'payment_reminders_flow',
        ),
      ).toBe(true)
    }))

  it('records a row and stage once, only for an automatic reminder, and keeps it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const [auto] = await w.insert(tx)
      const row = w.sale.rows[0]?.id ?? ''
      const stage = (t: DbOrTx, reminderId: string, s: 'due_day' | 'after_7' = 'due_day') =>
        t.insert(paymentReminderRows).values({
          organizationId: w.org.id,
          reminderId,
          subscriptionId: w.sale.id,
          scheduleRowId: row,
          stage: s,
        })
      await stage(tx, auto?.id ?? '')
      const [manual] = await onDay(tx, w.day(1), () =>
        w.insert(tx, { kind: 'manual', sentByUserId: w.grace.user.id, sentOn: w.day(1) }),
      )
      expect(
        isGuardViolation(
          await refused(tx, (t) => stage(t, manual?.id ?? '', 'after_7')),
          'payment_reminder_rows_flow',
        ),
      ).toBe(true)
      const [later] = await onDay(tx, w.day(2), () => w.insert(tx, { sentOn: w.day(2) }))
      expect(
        isUniqueViolation(
          await refused(tx, (t) => stage(t, later?.id ?? '')),
          'payment_reminder_rows_once',
        ),
      ).toBe(true)
      expect(
        isGuardViolation(
          await refused(tx, (t) =>
            t
              .delete(paymentReminderRows)
              .where(and(eq(paymentReminderRows.reminderId, auto?.id ?? ''))),
          ),
          'payment_reminder_rows_flow',
        ),
      ).toBe(true)
    }))

  it('refuses a row of another sale on a reminder', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const other = await w.activeSale('A-03', { dueOn: TODAY })
      const [auto] = await w.insert(tx)
      const e = await refused(tx, (t) =>
        t.insert(paymentReminderRows).values({
          organizationId: w.org.id,
          reminderId: auto?.id ?? '',
          subscriptionId: w.sale.id,
          scheduleRowId: other.rows[0]?.id ?? randomUUID(),
          stage: 'due_day',
        }),
      )
      expect(isForeignKeyViolation(e, 'payment_reminder_rows_row_fk')).toBe(true)
    }))

  it('refuses truncating either table', () =>
    withRollback(async (tx) => {
      for (const table of ['payment_reminders', 'payment_reminder_rows']) {
        const e = await refused(tx, (t) => t.execute(sql.raw(`truncate ${table} cascade`)))
        expect(isGuardViolation(e, 'payments_no_truncate')).toBe(true)
      }
    }))
})

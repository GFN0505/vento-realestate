import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, salesCalls, subscriptions } from '@/db/schema'
import { isCheckViolation, isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { overdueWorld } from '../overdue/overdue.test-world'
import { TODAY } from '../sales.test-world'
import { sweepSales } from '../settle'
import { logCall } from './calls.service'
import { contactHistory } from './calls-read'

// Calls (Sales slice 7 plan §8): logged under the sale's lock with an audit that never holds the
// note; refused on ended and paid-off sales; a promise from today to 30 days ahead, the newest
// winning; append-only in the database (0079), which also checks the window and the buyer.

const NOTE = 'Salary delayed, says he will transfer on Friday from his GTBank account'

/** A write in a savepoint, returning what it threw. */
function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

describe('sales.calls.log', { timeout: 30_000 }, () => {
  it('logs a promise to pay and audits the outcome and date, never the note', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const promiseOn = addDays(TODAY, 5)
      const call = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn,
        note: NOTE,
      })
      expect(call).toMatchObject({
        outcome: 'promised_to_pay',
        promiseOn,
        note: NOTE,
        loggedBy: { id: w.grace.user.id, name: 'Grace Umeh' },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.call.logged'),
          ),
        )
      expect(event?.targetId).toBe(w.sales.adaVg)
      expect(event?.metadata).toEqual({
        outcome: 'promised_to_pay',
        promiseOn,
        entityId: w.victoria.id,
        projectId: w.vg.id,
      })
      expect(JSON.stringify(event)).not.toContain('GTBank')
    }))

  it('logs a call on an offered sale too', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const call = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.offered,
        outcome: 'reached',
      })
      expect(call).toMatchObject({ outcome: 'reached', note: null, promiseOn: null })
    }))

  it('refuses a lapsed sale and one paid in full', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const { client } = w.client(w.grace.user)
      const [offer] = await tx
        .select({ until: subscriptions.offerValidUntil })
        .from(subscriptions)
        .where(eq(subscriptions.id, w.sales.offered))
      await sweepSales(tx, new Date(`${offer?.until}T23:30:00Z`))
      await expect(
        client.sales.calls.log({ subscriptionId: w.sales.offered, outcome: 'no_answer' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'sale_ended' } })
      // Test-only: no receipt flow here pays 24 months off at once.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(subscriptions)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(subscriptions.id, w.sales.adaVg))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        client.sales.calls.log({ subscriptionId: w.sales.adaVg, outcome: 'reached' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'sale_not_live' },
        message: expect.stringContaining('paid in full'),
      })
      expect(
        await tx.select().from(salesCalls).where(eq(salesCalls.organizationId, w.org.id)),
      ).toEqual([])
    }))

  it('refuses a promise 31 days out in the schema, the service and the database', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const late = addDays(TODAY, 31)
      await expect(
        w.client(w.grace.user).client.sales.calls.log({
          subscriptionId: w.sales.adaVg,
          outcome: 'promised_to_pay',
          promiseOn: late,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const ctx = await w.ctxOf(w.grace.user)
      await expect(
        logCall(ctx, {
          subscriptionId: w.sales.adaVg,
          outcome: 'promised_to_pay',
          promiseOn: late,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'promise_date' } })
      // The service's own day is a test seam; the database keeps to Lagos today.
      await expect(
        logCall(
          ctx,
          { subscriptionId: w.sales.adaVg, outcome: 'promised_to_pay', promiseOn: late },
          addDays(TODAY, 2),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'promise_date' } })
    }))

  it('is append-only and about the sale’s own buyer, in the database', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const call = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'reached',
      })
      const guard = 'sales_calls_flow' as const
      const updated = await refused(tx, (i) =>
        i.update(salesCalls).set({ outcome: 'disputes' }).where(eq(salesCalls.id, call.id)),
      )
      expect(isGuardViolation(updated, guard)).toBe(true)
      const deleted = await refused(tx, (i) =>
        i.delete(salesCalls).where(eq(salesCalls.id, call.id)),
      )
      expect(isGuardViolation(deleted, guard)).toBe(true)
      const truncated = await refused(tx, (i) => i.execute(sql`truncate sales_calls`))
      expect(isCheckViolation(truncated, 'sales_no_truncate')).toBe(true)
      const base = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        subscriptionId: w.sales.adaVg,
        loggedByUserId: w.grace.user.id,
      }
      const otherBuyer = await refused(tx, (i) =>
        i.insert(salesCalls).values({ ...base, contactId: w.chidi.id, outcome: 'reached' }),
      )
      expect(isGuardViolation(otherBuyer, guard)).toBe(true)
      const tooLate = await refused(tx, (i) =>
        i.insert(salesCalls).values({
          ...base,
          contactId: w.adaeze.id,
          outcome: 'promised_to_pay',
          promiseOn: addDays(TODAY, 31),
        }),
      )
      expect(isGuardViolation(tooLate, guard)).toBe(true)
    }))

  it('answers NOT_FOUND for a sale outside the member’s companies or organization', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      await expect(
        w.client(w.funmi.user).client.sales.calls.log({
          subscriptionId: w.sales.adaVg,
          outcome: 'reached',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      const { client } = clientAs(tx, other.owner)
      await expect(
        client.sales.calls.log({ subscriptionId: w.sales.adaVg, outcome: 'reached' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.sales.calls.history({ subscriptionId: w.sales.adaVg }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('sales.calls.history', { timeout: 30_000 }, () => {
  it('lists the newest calls first with who logged them, and the newest promise wins', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const sub = w.sales.adaVg
      const log = (
        user: typeof w.grace.user,
        outcome: 'reached' | 'promised_to_pay',
        days?: number,
      ) =>
        w.client(user).client.sales.calls.log({
          subscriptionId: sub,
          outcome,
          ...(days !== undefined && { promiseOn: addDays(TODAY, days) }),
        })
      await log(w.grace.user, 'promised_to_pay', 20)
      await log(w.org.owner, 'promised_to_pay', 3)
      await log(w.grace.user, 'reached')
      const history = await w
        .client(w.viewer.user)
        .client.sales.calls.history({ subscriptionId: sub })
      expect(history.items.map((i) => [i.outcome, i.loggedBy.id])).toEqual([
        ['reached', w.grace.user.id],
        ['promised_to_pay', w.org.owner.id],
        ['promised_to_pay', w.grace.user.id],
      ])
      // The newer promise (3 days) wins over the later date promised before it.
      expect(history.promiseOn).toBe(addDays(TODAY, 3))
      // Once its day has passed, there is no promise.
      const ctx = await w.ctxOf(w.grace.user)
      expect((await contactHistory(ctx, sub, addDays(TODAY, 4))).promiseOn).toBeNull()
    }))
})

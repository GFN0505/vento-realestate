import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, salesCalls, subscriptions } from '@/db/schema'
import { isCheckViolation, isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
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
        note: NOTE,
      })
      const guard = 'sales_calls_flow' as const
      const updated = await refused(tx, (i) =>
        i.update(salesCalls).set({ outcome: 'disputes' }).where(eq(salesCalls.id, call.id)),
      )
      expect(isGuardViolation(updated, guard)).toBe(true)
      // Removing the note is the one change, and only with who and when, and only once.
      const removal = {
        note: null,
        noteRemovedAt: new Date(),
        noteRemovedByUserId: w.grace.user.id,
      }
      const withOther = await refused(tx, (i) =>
        i
          .update(salesCalls)
          .set({ ...removal, outcome: 'disputes' })
          .where(eq(salesCalls.id, call.id)),
      )
      expect(isGuardViolation(withOther, guard)).toBe(true)
      const unsigned = await refused(tx, (i) =>
        i.update(salesCalls).set({ note: null }).where(eq(salesCalls.id, call.id)),
      )
      expect(isGuardViolation(unsigned, guard)).toBe(true)
      await tx.update(salesCalls).set(removal).where(eq(salesCalls.id, call.id))
      const again = await refused(tx, (i) =>
        i
          .update(salesCalls)
          .set({ noteRemovedByUserId: w.org.owner.id })
          .where(eq(salesCalls.id, call.id)),
      )
      expect(isGuardViolation(again, guard)).toBe(true)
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
  it('lists the newest calls first with who logged them; any later call ends a promise', () =>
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
      const history = () =>
        w.client(w.viewer.user).client.sales.calls.history({ subscriptionId: sub })
      await log(w.grace.user, 'promised_to_pay', 20)
      await log(w.org.owner, 'promised_to_pay', 3)
      // The newer promise (3 days) wins over the later date promised before it.
      expect((await history()).promiseOn).toBe(addDays(TODAY, 3))
      const ctx = await w.ctxOf(w.grace.user)
      expect((await contactHistory(ctx, sub, addDays(TODAY, 4))).promiseOn).toBeNull()
      await log(w.grace.user, 'reached')
      const after = await history()
      expect(
        after.items.map((i) => (i.kind === 'call' ? [i.outcome, i.loggedBy.id] : [i.kind])),
      ).toEqual([
        ['reached', w.grace.user.id],
        ['promised_to_pay', w.org.owner.id],
        ['promised_to_pay', w.grace.user.id],
      ])
      expect(after.promiseOn).toBeNull()
    }))

  it('shows notes only to people who chase buyers (Sales create or edit)', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const sub = w.sales.adaVg
      await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: sub,
        outcome: 'reached',
        note: NOTE,
      })
      const noteFor = async (user: typeof w.grace.user) =>
        (await w.client(user).client.sales.calls.history({ subscriptionId: sub })).items.flatMap(
          (i) => (i.kind === 'call' ? [i.note] : []),
        )[0]
      expect(await noteFor(w.grace.user)).toBe(NOTE)
      expect(await noteFor(w.org.owner)).toBe(NOTE)
      expect(await noteFor(w.viewer.user)).toBeNull()
      expect(await noteFor(w.aisha.user)).toBeNull()
      // Compliance edit can't read the note but must know one is there to remove it.
      const ngozi = await w.client(w.ngozi.user).client.sales.calls.history({ subscriptionId: sub })
      expect(ngozi.items[0]).toMatchObject({ kind: 'call', note: null, hasNote: true })
    }))

  it('lets a member limited by project log and read calls on its sales only', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const halima = await createMember(tx, w.org, {
        role: 'sales',
        name: 'Halima Sales',
        projectIds: [w.vg.id],
      })
      const { client } = w.client(halima.user)
      await client.sales.calls.log({ subscriptionId: w.sales.adaVg, outcome: 'reached' })
      expect(
        (await client.sales.calls.history({ subscriptionId: w.sales.adaVg })).items,
      ).toHaveLength(1)
      await expect(
        client.sales.calls.log({ subscriptionId: w.sales.adaPv, outcome: 'reached' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        client.sales.calls.history({ subscriptionId: w.sales.adaPv }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('sales.calls.removeNote', { timeout: 30_000 }, () => {
  it('erases the note for good, keeps the call, and audits without the text', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const call = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'promised_to_pay',
        promiseOn: TODAY,
        note: NOTE,
      })
      // Ngozi (Land & legal: Compliance edit, no Sales edit) may remove it too.
      const removed = await w
        .client(w.ngozi.user)
        .client.sales.calls.removeNote({ callId: call.id })
      expect(removed).toMatchObject({
        note: null,
        hasNote: false,
        noteRemoved: true,
        promiseOn: TODAY,
      })
      const [row] = await tx.select().from(salesCalls).where(eq(salesCalls.id, call.id))
      expect(row).toMatchObject({ note: null, noteRemovedByUserId: w.ngozi.user.id })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.call.note_removed'),
          ),
        )
      expect(event?.metadata).toEqual({
        callId: call.id,
        entityId: w.victoria.id,
        projectId: w.vg.id,
      })
      expect(JSON.stringify(event)).not.toContain('GTBank')
      // Idempotent: removing again changes nothing and audits nothing more.
      await w.client(w.grace.user).client.sales.calls.removeNote({ callId: call.id })
      const history = await w.client(w.grace.user).client.sales.calls.history({
        subscriptionId: w.sales.adaVg,
      })
      expect(history.items[0]).toMatchObject({ note: null, noteRemoved: true })
    }))

  it('needs Sales edit or Compliance edit, within scope', () =>
    withRollback(async (tx) => {
      const w = await overdueWorld(tx)
      const call = await w.client(w.grace.user).client.sales.calls.log({
        subscriptionId: w.sales.adaVg,
        outcome: 'reached',
        note: NOTE,
      })
      await expect(
        w.client(w.viewer.user).client.sales.calls.removeNote({ callId: call.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        w.client(w.funmi.user).client.sales.calls.removeNote({ callId: call.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      await expect(
        clientAs(tx, other.owner).client.sales.calls.removeNote({ callId: call.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

import { addDays } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  projects,
  reservations,
  salesDocuments,
  scheduleRows,
  subscriptionCharges,
  subscriptions,
  units,
} from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// Every trigger in 0057 (slice 3 plan §11 *Guards*): the services check first, so these prove a
// raw write or a forgotten path still can't break the rules. The balance trigger is deferred to
// commit; these tests never commit, so they make it fire at once with SET CONSTRAINTS.

async function refusedBy(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

const hit = (error: unknown, guard: GuardName) => isGuardViolation(error, guard)

async function world(tx: DbOrTx) {
  const w = await subscribeWorld(tx)
  const a02 = await w.unitId('A-02')
  const out = await w.client(w.grace.user).client.sales.subscriptions.create(
    saleInput({
      unitId: a02,
      contactId: w.adaeze.id,
      priceListId: w.list.id,
      listPrice: '85000000.00',
      plan: w.plan24,
      emailLetter: false,
    }),
  )
  if (out.status !== 'created') throw new Error('expected created')
  const [sub] = await tx
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.id, out.subscription.id))
  if (!sub) throw new Error('subscription missing')
  return { ...w, a02, sub }
}

describe('0057 subscription guards', () => {
  it('keeps the money and plan of a subscription fixed and its moves in order', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const at = eq(subscriptions.id, w.sub.id)
      const tries: [GuardName, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'subscriptions_flow',
          (i) => i.update(subscriptions).set({ contractPrice: '1.00' }).where(at),
        ],
        ['subscriptions_flow', (i) => i.update(subscriptions).set({ currency: 'USD' }).where(at)],
        [
          'subscriptions_flow',
          (i) =>
            i
              .update(subscriptions)
              .set({ status: 'completed', completedAt: sql`now()`, activatedAt: sql`now()` })
              .where(at),
        ],
        [
          'subscriptions_flow',
          (i) =>
            i
              .update(subscriptions)
              .set({ offerValidUntil: addDays(w.sub.offerValidUntil, 3) })
              .where(at),
        ],
        ['sales_history_kept', (i) => i.delete(subscriptions).where(at)],
        [
          'sales_history_kept',
          async (i) => {
            const held = await w.client(w.grace.user).client.sales.reservations.create({
              unitId: await w.unitId('A-03'),
              buyer: { contactId: w.chidi.id },
            })
            await i.delete(reservations).where(eq(reservations.id, held.id))
          },
        ],
      ]
      for (const [guard, write] of tries) {
        expect(hit(await refusedBy(tx, write), guard), guard).toBe(true)
      }
    }))

  it('keeps charges, letters and schedule rows as written', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const ofSub = eq(scheduleRows.subscriptionId, w.sub.id)
      const rows = await tx.select().from(scheduleRows).where(ofSub)
      const instalment = rows.find((r) => r.kind === 'instalment')
      if (!instalment) throw new Error('no instalment')
      const tries: [GuardName, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'subscription_charges_append_only',
          async (i) => {
            // The test list has no charges: add one (a raw insert) and then try to change it.
            const [c] = await i
              .insert(subscriptionCharges)
              .values({
                organizationId: w.org.id,
                subscriptionId: w.sub.id,
                position: 1,
                name: 'Legal fee',
                basis: 'fixed',
                amountNgn: '100000.00',
                currency: 'NGN',
                amount: '100000.00',
                due: 'with_deposit',
              })
              .returning({ id: subscriptionCharges.id })
            await i
              .update(subscriptionCharges)
              .set({ amount: '1.00' })
              .where(eq(subscriptionCharges.id, c?.id ?? ''))
          },
        ],
        [
          'sales_documents_fixed',
          (i) =>
            i
              .update(salesDocuments)
              .set({ number: 999 })
              .where(eq(salesDocuments.subscriptionId, w.sub.id)),
        ],
        [
          'schedule_rows_fixed',
          (i) =>
            i
              .update(scheduleRows)
              .set({ amount: '1.00' })
              .where(eq(scheduleRows.id, instalment.id)),
        ],
        [
          'schedule_rows_fixed',
          (i) =>
            i
              .update(scheduleRows)
              .set({ dueOn: addDays(instalment.dueOn, 1) })
              .where(eq(scheduleRows.id, instalment.id)),
        ],
        [
          'schedule_rows_balance',
          async (i) => {
            await i.execute(sql`set constraints all immediate`)
            // One row voided alone (`rescheduled` needs its reschedule since 0087: see
            // reschedule.guards.test.ts), so the live rows fall short of the contract.
            await i
              .update(scheduleRows)
              .set({ voidedAt: sql`now()`, voidReason: 'lapsed' })
              .where(eq(scheduleRows.id, instalment.id))
          },
        ],
        [
          'units_status_moves',
          (i) => i.update(units).set({ status: 'handed_over' }).where(eq(units.id, w.a02)),
        ],
      ]
      for (const [guard, write] of tries) {
        expect(hit(await refusedBy(tx, write), guard), guard).toBe(true)
      }
    }))

  it('refuses sales writes under an archived project, and TRUNCATE on every new table', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx.update(projects).set({ archivedAt: sql`now()` }).where(eq(projects.id, w.vg.id))
      const reserve = await refusedBy(tx, (i) =>
        i.insert(reservations).values({
          organizationId: w.org.id,
          projectId: w.vg.id,
          unitId: w.a02,
          contactId: w.chidi.id,
          heldUntil: new Date(Date.now() + 3_600_000),
          createdByUserId: w.grace.user.id,
        }),
      )
      expect(reserve).toBeInstanceOf(Error)
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining([
          'project_letter_terms',
          'reservations',
          'sales_documents',
          'schedule_rows',
          'subscription_charges',
          'subscriptions',
        ]),
      )
    }))
})

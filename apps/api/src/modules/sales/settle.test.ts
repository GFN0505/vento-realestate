import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  auditEvents,
  reservations,
  salesDocuments,
  scheduleRows,
  subscriptions,
  units,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import { sweepSales } from './settle'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// The 15-minute sweep and settleUnit (slice 3 plan §2 *Ending holds and offers*): an ended hold
// expires and an offer lapses after the last Lagos day of its offer, as the System, with the
// schedule and the letter voided and the unit available again. Assertions read only this world's
// rows: the sweep walks every organization.

const HOUR = 3_600_000

describe('sales sweep', () => {
  it('expires an ended hold and frees its unit', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const held = await w
        .client(w.grace.user)
        .client.sales.reservations.create({ unitId: a02, buyer: { contactId: w.adaeze.id } })
      await sweepSales(tx, new Date(Date.now() + 71 * HOUR))
      const [still] = await tx.select().from(reservations).where(eq(reservations.id, held.id))
      expect(still?.status).toBe('active')
      await sweepSales(tx, new Date(Date.now() + 73 * HOUR))
      const [ended] = await tx.select().from(reservations).where(eq(reservations.id, held.id))
      expect(ended).toMatchObject({ status: 'expired', endedByUserId: null })
      const [u] = await tx.select({ status: units.status }).from(units).where(eq(units.id, a02))
      expect(u?.status).toBe('available')
      const [audit] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.reservation.expired'),
          ),
        )
      expect(audit?.actorUserId ?? null).toBeNull()
    }))

  it('lapses an unpaid offer once its last Lagos day is over, voiding schedule and letter', () =>
    withRollback(async (tx) => {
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
      const id = out.subscription.id
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id))
      const until = sub?.offerValidUntil ?? ''
      // 22:30 UTC is 23:30 in Lagos: still the offer's last day.
      await sweepSales(tx, new Date(`${until}T22:30:00Z`))
      const [open] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id))
      expect(open?.status).toBe('offered')
      // 23:30 UTC is 00:30 the next Lagos day.
      await sweepSales(tx, new Date(`${until}T23:30:00Z`))
      const [lapsed] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id))
      expect(lapsed?.status).toBe('lapsed')
      expect(lapsed?.lapsedAt).not.toBeNull()
      const rows = await tx.select().from(scheduleRows).where(eq(scheduleRows.subscriptionId, id))
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.every((r) => r.voidReason === 'lapsed')).toBe(true)
      const docs = await tx
        .select()
        .from(salesDocuments)
        .where(eq(salesDocuments.subscriptionId, id))
      expect(docs.map((d) => d.status)).toEqual(['void'])
      const [u] = await tx.select({ status: units.status }).from(units).where(eq(units.id, a02))
      expect(u?.status).toBe('available')
      // A second run finds nothing more to do for this world.
      await sweepSales(tx, new Date(`${until}T23:45:00Z`))
      const lapses = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.subscription.lapsed'),
          ),
        )
      expect(lapses).toHaveLength(1)
    }))
})

import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  auditEvents,
  buyerProfiles,
  projectParcels,
  projects,
  reservations,
  units,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import { createEncumbrance } from '@/test/factories'
import { extendReservation, releaseReservation, reserve, undoRelease } from './reservations.service'
import { TODAY } from './sales.test-world'
import { subscribeWorld } from './subscriptions.test-world'

// Reservations (slice 3 plan §12 *Reserve*): reserve, refusals, extend once, release and Undo,
// and an ended hold settled by the next write on its unit.

const HOUR = 3_600_000

describe('reservations', () => {
  it('holds the unit for the buyer for 72 hours, audited, and refuses another buyer with who and until', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const grace = w.client(w.grace.user).client
      const held = await grace.sales.reservations.create({
        unitId: a02,
        buyer: { contactId: w.adaeze.id },
        note: 'Wants a corner',
      })
      expect(held).toMatchObject({
        status: 'active',
        buyer: { name: 'Adaeze Okonkwo' },
        unit: { number: 'A-02' },
        can: { extend: true, release: true, undo: false },
      })
      const span = new Date(held.heldUntil).getTime() - Date.now()
      expect(span).toBeGreaterThan(71 * HOUR)
      const [u] = await tx.select({ status: units.status }).from(units).where(eq(units.id, a02))
      expect(u?.status).toBe('reserved')
      // A moment later another agent loses the race; an older hold names the buyer and its end.
      await expect(
        grace.sales.reservations.create({ unitId: a02, buyer: { contactId: w.chidi.id } }),
      ).rejects.toMatchObject({ data: { reason: 'unit_taken' } })
      const ctx = await w.ctxOf(w.grace.user)
      const later = new Date(Date.now() + 10 * 60_000)
      await expect(
        reserve(
          ctx,
          { unitId: a02, buyer: { contactId: w.chidi.id } },
          { now: later, today: TODAY },
        ),
      ).rejects.toMatchObject({ data: { reason: 'unit_reserved' } })
      const audits = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.reservation.created'),
          ),
        )
      expect(audits).toHaveLength(1)
      // Never the note's text or the buyer's phone in the trail.
      expect(JSON.stringify(audits)).not.toContain('Wants a corner')
    }))

  it('quick-adds the buyer with the duplicate check', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const grace = w.client(w.grace.user).client
      const held = await grace.sales.reservations.create({
        unitId: await w.unitId('A-03'),
        buyer: {
          quickAdd: {
            kind: 'individual',
            name: 'Ifeoma Nnaji',
            phone: '+2348091112233',
            country: 'NG',
          },
        },
      })
      expect(held.buyer.name).toBe('Ifeoma Nnaji')
      await expect(
        grace.sales.reservations.create({
          unitId: await w.unitId('C-01'),
          buyer: {
            quickAdd: {
              kind: 'individual',
              name: 'Ada O.',
              phone: '+2348031234567',
              country: 'NG',
            },
          },
        }),
      ).rejects.toMatchObject({ data: { reason: 'possible_duplicate' } })
    }))

  it('refuses blocked land, no linked parcel, a sold unit and no price', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const grace = w.client(w.grace.user).client
      const reserveUnit = async (n: string) =>
        grace.sales.reservations.create({
          unitId: await w.unitId(n),
          buyer: { contactId: w.adaeze.id },
        })
      await expect(reserveUnit('A-04')).rejects.toMatchObject({ data: { reason: 'unit_taken' } })
      // Parkview has units but no list.
      await expect(reserveUnit('B-01')).rejects.toMatchObject({ data: { reason: 'no_price' } })
      await createEncumbrance(tx, w.org, w.plot, { type: 'court_order', blocksSales: true })
      await expect(reserveUnit('A-02')).rejects.toMatchObject({ data: { reason: 'sales_blocked' } })
      await tx.delete(projectParcels).where(eq(projectParcels.projectId, w.vg.id))
      await expect(reserveUnit('A-02')).rejects.toMatchObject({
        data: { reason: 'no_land_linked' },
      })
    }))

  it('extends once, releases with Undo, and Undo is refused once too late', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const now = new Date()
      const at = { now, today: TODAY }
      const a02 = await w.unitId('A-02')
      const held = await reserve(ctx, { unitId: a02, buyer: { contactId: w.adaeze.id } }, at)
      const extended = await extendReservation(
        ctx,
        { id: held.id, expectedVersion: 1, reason: 'Waiting on transfer' },
        at,
      )
      expect(new Date(extended.heldUntil).getTime() - new Date(held.heldUntil).getTime()).toBe(
        72 * HOUR,
      )
      expect(extended.can.extend).toBe(false)
      await expect(
        extendReservation(ctx, { id: held.id, expectedVersion: 2, reason: 'Again' }, at),
      ).rejects.toMatchObject({ data: { reason: 'already_extended' } })
      const released = await releaseReservation(ctx, { id: held.id }, at)
      expect(released).toMatchObject({
        status: 'released',
        releasedReason: 'person',
        can: { undo: true },
      })
      const [free] = await tx.select({ status: units.status }).from(units).where(eq(units.id, a02))
      expect(free?.status).toBe('available')
      const back = await undoRelease(ctx, { id: held.id }, at)
      expect(back).toMatchObject({ status: 'active', heldUntil: extended.heldUntil })
      await releaseReservation(ctx, { id: held.id }, at)
      await expect(
        undoRelease(
          ctx,
          { id: held.id },
          { now: new Date(now.getTime() + 16 * 60_000), today: at.today },
        ),
      ).rejects.toMatchObject({ data: { reason: 'undo_too_late' } })
    }))

  it('settles an ended hold on the next write to its unit, as the System', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const a02 = await w.unitId('A-02')
      const held = await reserve(ctx, { unitId: a02, buyer: { contactId: w.adaeze.id } })
      const later = { now: new Date(Date.now() + 73 * HOUR), today: TODAY }
      const fresh = await reserve(ctx, { unitId: a02, buyer: { contactId: w.chidi.id } }, later)
      expect(fresh.buyer.name).toBe('Chidi Eze')
      const [ended] = await tx.select().from(reservations).where(eq(reservations.id, held.id))
      expect(ended).toMatchObject({ status: 'expired', endedByUserId: null })
    }))

  it('refuses Undo when the land became blocked, the project closed or the buyer was archived', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const released = async (n: string) => {
        const held = await reserve(ctx, {
          unitId: await w.unitId(n),
          buyer: { contactId: w.adaeze.id },
        })
        await releaseReservation(ctx, { id: held.id })
        return held.id
      }
      const blocked = await released('A-02')
      const archivedBuyer = await released('A-03')
      const closed = await released('C-01')
      await tx.execute(sql`savepoint undo_checks`)
      await createEncumbrance(tx, w.org, w.plot, { type: 'court_order', blocksSales: true })
      await expect(undoRelease(ctx, { id: blocked })).rejects.toMatchObject({
        data: { reason: 'sales_blocked' },
      })
      await tx.execute(sql`rollback to savepoint undo_checks`)
      await tx
        .update(buyerProfiles)
        .set({ archivedAt: new Date(), archivedByUserId: w.grace.user.id })
        .where(eq(buyerProfiles.contactId, w.adaeze.id))
      await expect(undoRelease(ctx, { id: archivedBuyer })).rejects.toMatchObject({
        data: { reason: 'buyer_archived' },
      })
      await tx.execute(sql`rollback to savepoint undo_checks`)
      await tx.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, w.vg.id))
      await expect(undoRelease(ctx, { id: closed })).rejects.toMatchObject({
        data: { reason: 'project_closed' },
      })
    }))
})

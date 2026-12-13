import {
  type createReservationInput,
  type extendReservationInput,
  hasPermission,
  lagosTodayIso,
  type ReservationView,
  UNDO_MINUTES,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { cancelPendingFor, lockRequest } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { contacts, projects, reservations, units, users } from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockOrganization } from '@/modules/organization/organization.service'
import { loadProject, projectScope } from '@/modules/projects/project-access'
import { buyerArchivedConflict, loadBuyer } from './buyer-access'
import { createBuyer } from './buyers.service'
import { UNIT_SUBJECT } from './discount.approvals'
import { assertUnderHoldLimit } from './hold-limit'
import { assertOpenForSale, assertUnitFree, startSale } from './sale-ready'
import { lockUnit } from './sales-access'
import { salesRules } from './sales-settings.service'
import { freeUnitIfUnheld, settleUnit } from './settle'
import { RESERVATION_TARGET, type ReservationRecord } from './subscription-access'

// Reservations (slice 3 plan §2, §5): a hold on one unit for one buyer. Reserve, extend once,
// release with Undo; the sweep and settleUnit expire them. The unit row is where two agents meet.

type Ctx = ServiceContext
type At = { now: Date; today: string }

const nowAt = (): At => {
  const now = new Date()
  return { now, today: lagosTodayIso(now) }
}

const extender = alias(users, 'reservation_extender')

/** The reservation as the sheet shows it, with what this member may do now. */
export async function reservationView(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member' | 'user'>,
  id: string,
  now: Date = new Date(),
): Promise<ReservationView> {
  const [r] = await db
    .select({
      r: reservations,
      unitNumber: units.number,
      projectName: projects.name,
      buyerName: contacts.name,
      createdByName: users.name,
      extendedByName: extender.name,
    })
    .from(reservations)
    .innerJoin(
      units,
      and(eq(units.organizationId, reservations.organizationId), eq(units.id, reservations.unitId)),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, reservations.organizationId),
        eq(projects.id, reservations.projectId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, reservations.organizationId),
        eq(contacts.id, reservations.contactId),
      ),
    )
    .innerJoin(users, eq(users.id, reservations.createdByUserId))
    .leftJoin(extender, eq(extender.id, reservations.extendedByUserId))
    .where(and(projectScope(ctx), eq(reservations.id, id)))
  if (!r) throw notFound()
  const x = r.r
  const edit = hasPermission(ctx.member.permissions, 'sales', 'edit')
  const active = x.status === 'active'
  return {
    id: x.id,
    status: x.status,
    unit: {
      id: x.unitId,
      number: r.unitNumber,
      projectId: x.projectId,
      projectName: r.projectName,
    },
    buyer: { id: x.contactId, name: r.buyerName },
    heldUntil: x.heldUntil.toISOString(),
    note: x.note,
    createdByName: r.createdByName,
    extension:
      x.extendedAt && x.extensionReason
        ? {
            at: x.extendedAt.toISOString(),
            byName: r.extendedByName ?? 'Someone',
            reason: x.extensionReason,
          }
        : null,
    endedAt: x.endedAt?.toISOString() ?? null,
    releasedReason: x.releasedReason,
    approvalRequestId: x.approvalRequestId,
    subscriptionId: x.subscriptionId,
    version: x.version,
    can: {
      extend: edit && active && !x.extendedAt && !x.approvalRequestId,
      release: edit && active && mayRelease(ctx, x).allowed,
      undo: edit && undoable(x, now),
      subscribe:
        hasPermission(ctx.member.permissions, 'sales', 'create') &&
        active &&
        !x.approvalRequestId &&
        (x.createdByUserId === ctx.user.id ||
          hasPermission(ctx.member.permissions, 'sales', 'approve')),
    },
  }
}

function undoable(x: ReservationRecord, now: Date): boolean {
  return (
    x.status === 'released' &&
    x.releasedReason === 'person' &&
    x.endedAt !== null &&
    now.getTime() - x.endedAt.getTime() < UNDO_MINUTES * 60_000 &&
    x.heldUntil.getTime() > now.getTime()
  )
}

/** Reserve (sales.create): the unit held for the buyer for the organization's hold hours. */
export async function reserve(
  ctx: Ctx,
  input: z.output<typeof createReservationInput>,
  at: At = nowAt(),
): Promise<ReservationView> {
  const id = await ctx.db.transaction(async (tx) => {
    const projectId = await unitProjectId(tx, ctx, input.unitId)
    const start = await startSale(tx, ctx, projectId, input.unitId, at)
    const unit = start.unit
    await assertUnitFree(tx, ctx, start, null, { ownHoldOk: false, now: at.now })
    if (!start.listPrice) {
      throw conflict(
        'no_price',
        `${unit.number} has no price on the current list. Approve a price for it first.`,
      )
    }
    const contactId =
      'contactId' in input.buyer
        ? input.buyer.contactId
        : (await createBuyer({ ...ctx, db: tx }, input.buyer.quickAdd)).id
    const buyer = await loadBuyer(tx, ctx, contactId, { lock: 'share' })
    if (buyer.archivedAt) throw buyerArchivedConflict(buyer.name)
    await assertUnderHoldLimit(tx, ctx, at.now)
    const { holdHours } = await salesRules(tx, ctx.organizationId)
    const heldUntil = new Date(at.now.getTime() + holdHours * 3_600_000)
    const [row] = await tx
      .insert(reservations)
      .values({
        organizationId: ctx.organizationId,
        projectId: start.project.id,
        unitId: unit.id,
        contactId: buyer.id,
        heldUntil,
        note: input.note ?? null,
        createdByUserId: ctx.user.id,
      })
      .returning({ id: reservations.id })
    if (!row) throw new Error('reservation insert failed')
    await tx
      .update(units)
      .set({ status: 'reserved', updatedAt: sql`now()` })
      .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, unit.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.reservation.created',
      actor: actorOf(ctx),
      target: { type: RESERVATION_TARGET, id: row.id, label: `Unit ${unit.number}` },
      after: { heldUntil: heldUntil.toISOString(), hasNote: Boolean(input.note) },
      metadata: {
        projectId: start.project.id,
        entityId: start.project.entityId,
        unitId: unit.id,
        contactId: buyer.id,
      },
    })
    return row.id
  })
  return reservationView(ctx.db, ctx, id, at.now)
}

async function unitProjectId(tx: DbOrTx, ctx: Ctx, unitId: string): Promise<string> {
  const [row] = await tx
    .select({ projectId: units.projectId })
    .from(units)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, units.organizationId), eq(projects.id, units.projectId)),
    )
    .where(and(projectScope(ctx), eq(units.id, unitId)))
  if (!row) throw notFound()
  return row.projectId
}

/**
 * The reservation's project, unit and the reservation itself, locked in that order, in scope.
 * The unit is settled first (an ended hold reads as ended).
 */
async function lockReservation(tx: DbOrTx, ctx: Ctx, id: string, at: At) {
  const [ref] = await tx
    .select({ projectId: reservations.projectId, unitId: reservations.unitId })
    .from(reservations)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, reservations.organizationId),
        eq(projects.id, reservations.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(reservations.id, id)))
  if (!ref) throw notFound()
  const start = await startSaleLoose(tx, ctx, ref.projectId, ref.unitId, at)
  const [r] = await tx
    .select()
    .from(reservations)
    .where(and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, id)))
    .for('update')
  if (!r) throw notFound()
  return { ...start, r }
}

/**
 * Locks project and unit and settles the unit, without the "open for sale" checks: releasing or
 * extending a hold works on a blocked or archived project too (letting go is always allowed).
 */
async function startSaleLoose(tx: DbOrTx, ctx: Ctx, projectId: string, unitId: string, at: At) {
  const project = await loadProject(tx, ctx, projectId, { lock: true })
  const unit = await lockUnit(tx, ctx, project.id, unitId)
  await settleUnit(
    tx,
    ctx.organizationId,
    { id: unit.id, projectId: project.id, number: unit.number, entityId: project.entityId },
    at.now,
    at.today,
  )
  return { project, unit }
}

function endedConflict() {
  return conflict('reservation_ended', 'This reservation has ended. Reserve the unit again.')
}

function assertVersion(r: ReservationRecord, expected: number): void {
  if (r.version !== expected) {
    throw conflict(
      'stale',
      'This reservation changed a moment ago. Check the latest, then try again.',
    )
  }
}

/** Extend once (sales.edit) by up to one hold, with a reason. */
export async function extendReservation(
  ctx: Ctx,
  input: z.output<typeof extendReservationInput>,
  at: At = nowAt(),
): Promise<ReservationView> {
  await ctx.db.transaction(async (tx) => {
    const { project, unit, r } = await lockReservation(tx, ctx, input.id, at)
    if (r.status !== 'active') throw endedConflict()
    assertVersion(r, input.expectedVersion)
    if (r.extendedAt) {
      throw conflict('already_extended', 'This reservation was already extended once.')
    }
    if (r.approvalRequestId) {
      throw conflict(
        'discount_pending',
        'A discount for this unit is waiting for approval; the unit stays held until it is decided.',
      )
    }
    const { holdHours } = await salesRules(tx, ctx.organizationId)
    const heldUntil = new Date(r.heldUntil.getTime() + holdHours * 3_600_000)
    await tx
      .update(reservations)
      .set({
        heldUntil,
        extendedAt: at.now,
        extendedByUserId: ctx.user.id,
        extensionReason: input.reason,
        version: sql`${reservations.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, r.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.reservation.extended',
      actor: actorOf(ctx),
      target: { type: RESERVATION_TARGET, id: r.id, label: `Unit ${unit.number}` },
      before: { heldUntil: r.heldUntil.toISOString() },
      after: { heldUntil: heldUntil.toISOString() },
      metadata: {
        projectId: project.id,
        entityId: project.entityId,
        unitId: unit.id,
        reason: input.reason,
      },
    })
  })
  return reservationView(ctx.db, ctx, input.id, at.now)
}

/**
 * Who may release a hold (owner decision B, 9 Dec 2026): its maker with Sales edit; anyone else's,
 * or one waiting on a discount approval, needs Sales approve as well (a sales manager: Owner and
 * whoever the organization lets approve sales). There is no separate "manage" action.
 */
function mayRelease(
  ctx: Pick<ServiceContext, 'member' | 'user'>,
  r: Pick<ReservationRecord, 'createdByUserId' | 'approvalRequestId'>,
) {
  const manager = hasPermission(ctx.member.permissions, 'sales', 'approve')
  return {
    allowed: manager || (r.createdByUserId === ctx.user.id && !r.approvalRequestId),
    manager,
  }
}

/** Release (sales.edit), with Undo for 15 minutes. */
export async function releaseReservation(
  ctx: Ctx,
  input: { id: string },
  at: At = nowAt(),
): Promise<ReservationView> {
  await ctx.db.transaction(async (tx) => {
    // A manager releasing an approval hold also cancels its request: the organization and the
    // request are locked first, in the engine's own order, then project → unit → reservation.
    const [peek] = await tx
      .select({ approvalRequestId: reservations.approvalRequestId })
      .from(reservations)
      .where(
        and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, input.id)),
      )
    if (peek?.approvalRequestId && hasPermission(ctx.member.permissions, 'sales', 'approve')) {
      await lockOrganization(tx, ctx.organizationId)
      await lockRequest(tx, ctx.organizationId, peek.approvalRequestId)
    }
    const { project, unit, r } = await lockReservation(tx, ctx, input.id, at)
    if (r.status !== 'active') throw endedConflict()
    const may = mayRelease(ctx, r)
    if (!may.allowed) {
      if (r.approvalRequestId) {
        throw conflict(
          'discount_pending',
          'A discount for this unit is waiting for approval. Cancel the request to release the unit.',
        )
      }
      throw forbidden('permission', 'Only a sales manager can release a hold someone else made.')
    }
    if (r.approvalRequestId && r.approvalRequestId !== peek?.approvalRequestId)
      throw endedConflict()
    await tx
      .update(reservations)
      .set({
        status: 'released',
        releasedReason: 'person',
        endedAt: at.now,
        endedByUserId: ctx.user.id,
        version: sql`${reservations.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, r.id)))
    if (r.approvalRequestId) {
      // The discount it waited for has nothing left to hold: its request ends as cancelled.
      await cancelPendingFor(
        tx,
        ctx,
        'sales.discount.approve',
        { type: UNIT_SUBJECT, id: unit.id },
        `${ctx.user.name} released the unit`,
      )
    }
    await freeUnitIfUnheld(tx, ctx.organizationId, unit.id)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.reservation.released',
      actor: actorOf(ctx),
      target: { type: RESERVATION_TARGET, id: r.id, label: `Unit ${unit.number}` },
      metadata: {
        projectId: project.id,
        entityId: project.entityId,
        unitId: unit.id,
        reason: 'person',
        ...(r.approvalRequestId && { approvalRequestId: r.approvalRequestId }),
      },
    })
  })
  return reservationView(ctx.db, ctx, input.id, at.now)
}

/** Undo a release: the same buyer and end time, if the unit is still free and time remains. */
export async function undoRelease(
  ctx: Ctx,
  input: { id: string },
  at: At = nowAt(),
): Promise<ReservationView> {
  await ctx.db.transaction(async (tx) => {
    const { project, unit, r } = await lockReservation(tx, ctx, input.id, at)
    const tooLate = () =>
      conflict('undo_too_late', "It's too late to undo this. Reserve the unit again.")
    if (!undoable(r, at.now)) throw tooLate()
    if (unit.status !== 'available' || unit.archivedAt) throw tooLate()
    // Undo is a new hold in all but name (code review): the project, its land and the buyer must
    // still allow one, with the same refusals as Reserve.
    await assertOpenForSale(tx, ctx, project)
    const buyer = await loadBuyer(tx, ctx, r.contactId, { lock: 'share' })
    if (buyer.archivedAt) throw buyerArchivedConflict(buyer.name)
    await assertUnitFree(tx, ctx, { project, unit, listId: null, listPrice: null }, null, {
      ownHoldOk: false,
      now: at.now,
    }).catch(() => {
      throw tooLate()
    })
    await tx
      .update(reservations)
      .set({
        status: 'active',
        releasedReason: null,
        endedAt: null,
        endedByUserId: null,
        version: sql`${reservations.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(reservations.organizationId, ctx.organizationId), eq(reservations.id, r.id)))
    await tx
      .update(units)
      .set({ status: 'reserved', updatedAt: sql`now()` })
      .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, unit.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.reservation.restored',
      actor: actorOf(ctx),
      target: { type: RESERVATION_TARGET, id: r.id, label: `Unit ${unit.number}` },
      metadata: { projectId: project.id, entityId: project.entityId, unitId: unit.id },
    })
  })
  return reservationView(ctx.db, ctx, input.id, at.now)
}

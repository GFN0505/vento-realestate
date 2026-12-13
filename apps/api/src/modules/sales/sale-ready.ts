import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { projectParcels, reservations, subscriptions, units, users } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { assertParcelsNotBlocked } from '@/modules/land/sales-block'
import { loadProject, type ProjectRecord } from '@/modules/projects/project-access'
import { currentListIdSql, unitPriceOnSql } from './price-sql'
import { lockUnit, type UnitRecord } from './sales-access'
import { settleUnit } from './settle'

// Where reserve and subscribe start (slice 3 plan §4): the project locked and open for sale, its
// land not blocked, the unit locked and settled, its price on the current list. Lock order:
// project → unit → reservation → subscription (decision 0042).

type Ctx = Pick<ServiceContext, 'organizationId' | 'member' | 'features' | 'user'>

export type SaleStart = {
  project: ProjectRecord
  unit: UnitRecord
  /** The current list and the unit's price on it, or null when it has none. */
  listId: string | null
  listPrice: string | null
}

/** "Victoria Gardens Phase 2 is archived, so nothing new is sold on it." */
function closedConflict(p: ProjectRecord) {
  return conflict(
    'project_closed',
    p.entityArchived
      ? `${p.entityName} is archived, so nothing new is sold on its projects.`
      : `${p.name} is archived, so nothing new is sold on it.`,
  )
}

/**
 * The locked project may take a new hold or sale: it and its company aren't archived, its land
 * is linked (with Land on) and none of it blocks sales. Undo of a release checks it too.
 */
export async function assertOpenForSale(
  tx: DbOrTx,
  ctx: Ctx,
  project: ProjectRecord,
): Promise<void> {
  if (project.archivedAt || project.entityArchived) throw closedConflict(project)
  const links = await tx
    .select({ parcelId: projectParcels.parcelId })
    .from(projectParcels)
    .where(
      and(
        eq(projectParcels.organizationId, ctx.organizationId),
        eq(projectParcels.projectId, project.id),
      ),
    )
  if (links.length === 0 && ctx.features.has('land')) {
    throw conflict(
      'no_land_linked',
      `Link the land ${project.name} is built on before selling its units.`,
    )
  }
  await assertParcelsNotBlocked(
    tx,
    ctx,
    links.map((l) => l.parcelId),
  )
}

/**
 * Locks the project (open for sale and its land not blocked), then the unit, and settles the unit
 * (an ended hold expires, an ended offer with nothing received lapses). NOT_FOUND outside scope.
 */
export async function startSale(
  tx: DbOrTx,
  ctx: Ctx,
  projectId: string,
  unitId: string,
  at: { now: Date; today: string },
): Promise<SaleStart> {
  const project = await loadProject(tx, ctx, projectId, { lock: true })
  await assertOpenForSale(tx, ctx, project)
  const unit = await lockUnit(tx, ctx, project.id, unitId)
  await settleUnit(
    tx,
    ctx.organizationId,
    { id: unit.id, projectId: project.id, number: unit.number, entityId: project.entityId },
    at.now,
    at.today,
  )
  const [fresh] = await tx
    .select({
      unit: units,
      listId: sql<
        string | null
      >`${currentListIdSql(at.today, units.organizationId, units.projectId)}`,
    })
    .from(units)
    .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, unit.id)))
  if (!fresh) throw new Error('startSale: the locked unit vanished')
  const listPrice = fresh.listId
    ? await priceOn(tx, ctx.organizationId, fresh.listId, unit.id)
    : null
  return { project, unit: fresh.unit, listId: fresh.listId, listPrice }
}

async function priceOn(tx: DbOrTx, organizationId: string, listId: string, unitId: string) {
  const [row] = await tx
    .select({ price: unitPriceOnSql(sql`${listId}::uuid`) })
    .from(units)
    .where(and(eq(units.organizationId, organizationId), eq(units.id, unitId)))
  return row?.price ?? null
}

/** "Grace" from "Grace Umeh": how a colleague is named in what to do next. */
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/**
 * The unit is free for this buyer: available, or reserved by this buyer's own active hold (which
 * a subscription converts). Otherwise CONFLICT `unit_reserved` (held for someone else, named with
 * the end) or `unit_taken` (sold or offered, or a hold a moment ago). Returns the buyer's hold.
 */
export async function assertUnitFree(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  start: SaleStart,
  forContactId: string | null,
  options: { ownHoldOk: boolean; now: Date },
): Promise<{ id: string; version: number; approvalRequestId: string | null } | null> {
  const u = start.unit
  if (u.archivedAt || u.status === 'not_released') {
    throw conflict('no_price', `${u.number} isn't for sale. Pick another unit.`)
  }
  const [hold] = await tx
    .select({
      id: reservations.id,
      contactId: reservations.contactId,
      heldUntil: reservations.heldUntil,
      version: reservations.version,
      approvalRequestId: reservations.approvalRequestId,
      createdAt: reservations.createdAt,
      byName: users.name,
      buyerName: sql<string>`(select c.name from contacts c
        where c.organization_id = ${reservations.organizationId} and c.id = ${reservations.contactId})`,
    })
    .from(reservations)
    .innerJoin(users, eq(users.id, reservations.createdByUserId))
    .where(
      and(
        eq(reservations.organizationId, ctx.organizationId),
        eq(reservations.unitId, u.id),
        eq(reservations.status, 'active'),
      ),
    )
    .for('update', { of: reservations })
  if (hold) {
    if (options.ownHoldOk && hold.contactId === forContactId) {
      return { id: hold.id, version: hold.version, approvalRequestId: hold.approvalRequestId }
    }
    // Held within the last two minutes: the other agent won the race for it.
    if (options.now.getTime() - hold.createdAt.getTime() < JUST_NOW_MS) {
      throw conflict(
        'unit_taken',
        `${u.number} was just reserved by ${hold.byName}. Pick another unit.`,
      )
    }
    throw conflict(
      'unit_reserved',
      `${u.number} is reserved for ${hold.buyerName} by ${hold.byName} until ${heldUntilText(hold.heldUntil)}. Ask ${firstName(hold.byName)} to release it, or pick another unit.`,
    )
  }
  const [open] = await tx
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, ctx.organizationId),
        eq(subscriptions.unitId, u.id),
        sql`${subscriptions.status} in ('offered', 'active', 'completed')`,
      ),
    )
  if (open || u.status !== 'available') {
    throw conflict('unit_taken', `${u.number} is already sold or on offer. Pick another unit.`)
  }
  return null
}

const JUST_NOW_MS = 2 * 60 * 1000

/** "5 Dec, 14:00" in Lagos. */
export function heldUntilText(at: Date): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at)
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
  }).format(at)
  return `${day}, ${time}`
}

/** The unit has a price on the current list, or CONFLICT `no_price`. */
export function assertPriced(start: SaleStart): { listId: string; listPrice: string } {
  if (!start.listId || !start.listPrice) {
    throw conflict(
      'no_price',
      `${start.unit.number} has no price on the current list. Approve a price for it first.`,
    )
  }
  return { listId: start.listId, listPrice: start.listPrice }
}

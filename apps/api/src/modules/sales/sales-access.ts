import { and, desc, eq, inArray, type SQL } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { auditEvents, priceLists, projects, units, type unitTypes } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import {
  assertWritable,
  loadProject,
  type ProjectRecord,
  projectScope,
} from '@/modules/projects/project-access'

// Who may reach which unit, type and price list (plan §5): all three reach scope through their
// project (projectScope, decision 0030), so one outside it, or in another organization, is
// NOT_FOUND whatever the id. Units have no company of their own: the project's is theirs.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** The approval subject of a price list: one pending `sales.price_list.approve` per list. */
export const PRICE_LIST_SUBJECT = 'price_list'

/** Units joined to their project (same organization by the composite key). */
export const unitProjectJoin = and(
  eq(projects.organizationId, units.organizationId),
  eq(projects.id, units.projectId),
) as SQL

type Owned = typeof units | typeof unitTypes | typeof priceLists

/** The project a unit, type or list belongs to, when that project is in scope; else NOT_FOUND. */
export async function projectIdOf(
  db: DbOrTx,
  ctx: ScopeCtx,
  table: Owned,
  id: string,
): Promise<string> {
  const [row] = await db
    .select({ projectId: table.projectId })
    .from(table)
    .innerJoin(
      projects,
      and(eq(projects.organizationId, table.organizationId), eq(projects.id, table.projectId)),
    )
    .where(and(projectScope(ctx), eq(table.id, id)))
  if (!row) throw notFound()
  return row.projectId
}

/** The project, locked (then its company), and writable: every Sales write starts here. */
export async function lockWritableProject(
  tx: DbOrTx,
  ctx: ScopeCtx,
  projectId: string,
): Promise<ProjectRecord> {
  const p = await loadProject(tx, ctx, projectId, { lock: true })
  assertWritable(p)
  return p
}

export type UnitRecord = typeof units.$inferSelect

/** A unit of this project, locked for update; the caller holds the project's lock first. */
export async function lockUnits(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  projectId: string,
  ids: readonly string[],
): Promise<UnitRecord[]> {
  if (ids.length === 0) return []
  return (
    tx
      .select()
      .from(units)
      .where(
        and(
          eq(units.organizationId, ctx.organizationId),
          eq(units.projectId, projectId),
          inArray(units.id, [...ids]),
        ),
      )
      // A fixed order, so two callers locking overlapping sets can't deadlock.
      .orderBy(units.id)
      .for('update')
  )
}

export async function lockUnit(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  projectId: string,
  id: string,
): Promise<UnitRecord> {
  const [row] = await lockUnits(tx, ctx, projectId, [id])
  if (!row) throw notFound()
  return row
}

export type PriceListRecord = typeof priceLists.$inferSelect

/** The list, locked for update; the caller holds its project's lock first. */
export async function lockPriceList(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  projectId: string,
  id: string,
): Promise<PriceListRecord> {
  const [row] = await tx
    .select()
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, ctx.organizationId),
        eq(priceLists.projectId, projectId),
        eq(priceLists.id, id),
      ),
    )
    .for('update')
  if (!row) throw notFound()
  return row
}

/** What every Sales audit event carries (plan §6). */
export function salesMetadata(p: Pick<ProjectRecord, 'id' | 'entityId'>) {
  return { projectId: p.id, entityId: p.entityId }
}

/** "A-14 · Victoria Gardens Phase 2": every unit event points here. */
export function unitTarget(u: Pick<UnitRecord, 'id' | 'number'>, p: Pick<ProjectRecord, 'name'>) {
  return { type: 'unit', id: u.id, label: `${u.number} · ${p.name}` }
}

/** "Phase 3 prices · Victoria Gardens Phase 2": every price-list event points here. */
export function listTarget(
  l: Pick<PriceListRecord, 'id' | 'name'>,
  p: Pick<ProjectRecord, 'name'>,
) {
  return { type: PRICE_LIST_SUBJECT, id: l.id, label: `${l.name} · ${p.name}` }
}

/** Who last changed a unit or list, from its audit trail ("Someone" when it doesn't say). */
export async function lastChangedBy(
  db: DbOrTx,
  organizationId: string,
  target: { type: string; id: string },
): Promise<string> {
  const [row] = await db
    .select({
      actorUserId: auditEvents.actorUserId,
      actorName: auditEvents.actorName,
      actorStanding: ACTOR_STANDING,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetType, target.type),
        eq(auditEvents.targetId, target.id),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}

/** CONFLICT `stale` naming who saved, when the version isn't the one the sheet loaded. */
export async function assertFresh(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  record: { id: string; version: number },
  expected: number,
  target: { type: string; what: string },
): Promise<void> {
  if (record.version === expected) return
  const name = await lastChangedBy(db, ctx.organizationId, { type: target.type, id: record.id })
  throw conflict(
    'stale',
    `${name} changed ${target.what} a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

export function hasSaleConflict(number: string, what: 'held back' | 'archived' | 'changed') {
  const only =
    what === 'held back'
      ? 'Only available units can be held back.'
      : what === 'archived'
        ? 'Only available or unreleased units can be archived.'
        : 'Only its notes can change.'
  return conflict('has_sale', `${number} has a sale. ${only}`)
}

export function numberTakenConflict(number: string) {
  return conflict('number_taken', `${number} is already a unit in this project.`)
}

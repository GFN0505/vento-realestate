import {
  currentList,
  hasPermission,
  lagosTodayIso,
  listPhase,
  type listUnitsInput,
  UNIT_STATUSES,
  type UnitDetail,
  type UnitGrid,
  type UnitGridFilter,
  type UnitList,
  type UnitListFilter,
  type UnitRow,
  type unitGridInput,
} from '@vento/shared'
import { and, asc, desc, eq, isNotNull, isNull, like, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import { priceLists, projectAreas, projects, units, unitTypes, users } from '@/db/schema'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  loadProject,
  type ProjectRecord,
  projectScope,
  readOnlyReason,
} from '@/modules/projects/project-access'
import { liveAreas } from './areas'
import {
  currentListIdSql,
  listPriceColumns,
  unitBlockedSql,
  unitCurrentListSql,
  unitPriceOnSql,
  unitPriceSourceSql,
} from './price-sql'
import { NO_UNITS, unitCountColumns, unitCounts } from './project-units'
import { hasSaleConflict, projectIdOf, unitProjectJoin } from './sales-access'
import { projectBlock } from './unit-blocks'
import { unitSaleState } from './unit-sale-state'
import { typesOf } from './unit-types.service'

// How units read (plan §4): the grid (one project, by block, ≤ 300 a page, its types and areas
// once), the list (units in view, sorted and searched) and the detail (price history, the land
// block, what the viewer may do). List prices come from price-sql.ts only (decision 0040); the
// block from Land's rule, read now.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const SOLD = sql`${units.status} in ('subscribed', 'allocated', 'handed_over')`

/** The Status chip as a condition on `units` (with the price on `listId`). */
function statusCondition(filter: UnitGridFilter | UnitListFilter, listId: SQL): SQL {
  switch (filter) {
    case 'available':
      return sql`(${units.status} = 'available' and not ${unitBlockedSql})`
    case 'reserved':
      return sql`${units.status} = 'reserved'`
    case 'sold':
      return SOLD
    case 'not_released':
      return sql`${units.status} = 'not_released'`
    case 'blocked':
      return unitBlockedSql
    case 'no_price':
      return sql`(${units.status} = 'available' and ${unitPriceOnSql(listId)} is null)`
    case 'archived':
      return sql`${units.archivedAt} is not null`
  }
}

/** The project's current list (the shared fragment), or null. */
export async function currentListOf(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  today: string,
): Promise<{ id: string; name: string; effectiveFrom: string } | null> {
  const [row] = await db
    .select({ id: priceLists.id, name: priceLists.name, effectiveFrom: priceLists.effectiveFrom })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, organizationId),
        eq(
          priceLists.id,
          currentListIdSql(today, sql`${organizationId}::uuid`, sql`${projectId}::uuid`),
        ),
      ),
    )
  return row ?? null
}

const listIdParam = (id: string | null): SQL => sql`${id}::uuid`

function canOnProject(ctx: ReadCtx, p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>) {
  const writable = readOnlyReason(p) === null
  const perms = ctx.member.permissions
  return {
    create: writable && hasPermission(perms, 'sales', 'create'),
    edit: writable && hasPermission(perms, 'sales', 'edit'),
    delete: writable && hasPermission(perms, 'sales', 'delete'),
  }
}

/** One project's units by block: the Units page and the project's Units tab. */
export async function unitGrid(
  ctx: ReadCtx,
  input: z.output<typeof unitGridInput>,
  today: string = lagosTodayIso(),
): Promise<UnitGrid> {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const current = await currentListOf(ctx.db, ctx.organizationId, p.id, today)
  const listId = listIdParam(current?.id ?? null)
  const where = and(
    eq(units.organizationId, ctx.organizationId),
    eq(units.projectId, p.id),
    isNull(units.archivedAt),
    input.typeId ? eq(units.unitTypeId, input.typeId) : undefined,
    input.status ? statusCondition(input.status, listId) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count], counts, types, areas, block] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: units.id,
          number: units.number,
          areaId: units.areaId,
          typeId: units.unitTypeId,
          status: units.status,
          ...listPriceColumns(today, listId),
        })
        .from(units)
        .leftJoin(
          projectAreas,
          and(
            eq(projectAreas.organizationId, units.organizationId),
            eq(projectAreas.id, units.areaId),
          ),
        )
        .where(where)
        // Blocks in the project's order (no block last), then numbers.
        .orderBy(
          sql`${projectAreas.sortOrder} asc nulls last`,
          asc(sql`lower(${units.number})`),
          asc(units.id),
        )
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(units).where(where),
    async () => (await unitCounts(ctx.db, ctx.organizationId, [p.id], today)).get(p.id),
    () => typesOf(ctx.db, ctx.organizationId, p.id),
    () => liveAreas(ctx.db, ctx.organizationId, p.id),
    () => projectBlock(ctx.db, ctx, p.id),
  ])
  return {
    ...toPage(rows, input, count?.n ?? 0),
    project: {
      id: p.id,
      name: p.name,
      entityId: p.entityId,
      entityName: p.entityName,
      readOnly: readOnlyReason(p),
    },
    types,
    areas: areas.map(({ id, name }) => ({ id, name })),
    counts: counts ?? NO_UNITS,
    currentList: current,
    block: block.block,
    needsParcel: block.needsParcel,
    can: canOnProject(ctx, p),
  }
}

const STATUS_ORDER = sql.raw(`array[${UNIT_STATUSES.map((s) => `'${s}'`).join(',')}]::text[]`)

const unitArea = alias(projectAreas, 'unit_area')

/** Units in view: the list, its counts, and ⌘K's search. Ids outside scope give an empty list. */
export async function listUnits(
  ctx: ReadCtx,
  input: z.output<typeof listUnitsInput>,
  today: string = lagosTodayIso(),
): Promise<UnitList> {
  const price = listPriceColumns(today).listPrice
  const q = input.q?.trim()
  const base = and(
    projectScope(ctx),
    input.projectId ? eq(units.projectId, input.projectId) : undefined,
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
    input.typeId ? eq(units.unitTypeId, input.typeId) : undefined,
    q ? like(sql`lower(${units.number})`, likePattern(q.toLowerCase())) : undefined,
  )
  const live = and(base, isNull(units.archivedAt))
  // Each unit's price reads its own project's current list.
  const filtered =
    input.status === 'archived'
      ? and(base, isNotNull(units.archivedAt))
      : and(
          live,
          input.status ? statusCondition(input.status, unitCurrentListSql(today)) : undefined,
        )
  const dir = input.dir === 'desc' ? desc : asc
  const order: SQL[] = {
    number: [dir(sql`lower(${units.number})`)],
    price: [sql`${price} ${sql.raw(input.dir === 'desc' ? 'desc' : 'asc')} nulls last`],
    status: [dir(sql`array_position(${STATUS_ORDER}, ${units.status}::text)`)],
    updated: [dir(units.updatedAt)],
  }[input.sort]
  const { limit, offset } = pageOffset(input)
  const [rows, [count], [counts]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: units.id,
          number: units.number,
          projectId: projects.id,
          projectName: projects.name,
          areaId: unitArea.id,
          areaName: unitArea.name,
          typeId: unitTypes.id,
          typeName: unitTypes.name,
          sizeSqm: units.sizeSqm,
          status: units.status,
          listPrice: price,
          blocked: unitBlockedSql,
          archivedAt: units.archivedAt,
        })
        .from(units)
        .innerJoin(projects, unitProjectJoin)
        .innerJoin(
          unitTypes,
          and(
            eq(unitTypes.organizationId, units.organizationId),
            eq(unitTypes.id, units.unitTypeId),
          ),
        )
        .leftJoin(
          unitArea,
          and(eq(unitArea.organizationId, units.organizationId), eq(unitArea.id, units.areaId)),
        )
        .where(filtered)
        .orderBy(...order, asc(units.id))
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(units)
        .innerJoin(projects, unitProjectJoin)
        .where(filtered),
    () =>
      ctx.db
        .select(unitCountColumns(today))
        .from(units)
        .innerJoin(projects, unitProjectJoin)
        .where(live),
  ])
  const items: UnitRow[] = rows.map((r) => ({
    id: r.id,
    number: r.number,
    project: { id: r.projectId, name: r.projectName },
    area: r.areaId && r.areaName ? { id: r.areaId, name: r.areaName } : null,
    type: { id: r.typeId, name: r.typeName },
    sizeSqm: r.sizeSqm,
    status: r.status,
    listPrice: r.listPrice,
    blocked: r.blocked,
    archivedAt: r.archivedAt?.toISOString() ?? null,
  }))
  return { ...toPage(items, input, count?.n ?? 0), counts: counts ?? NO_UNITS }
}

/** Every approved list of the project with this unit's price on it, newest date first. */
async function priceHistory(db: DbOrTx, organizationId: string, projectId: string, unitId: string) {
  const listId = qualified(priceLists.id)
  const rows = await db
    .select({
      id: priceLists.id,
      name: priceLists.name,
      effectiveFrom: priceLists.effectiveFrom,
      status: priceLists.status,
      price: unitPriceOnSql(listId),
      source: unitPriceSourceSql(listId),
    })
    .from(priceLists)
    .innerJoin(
      units,
      and(eq(units.organizationId, priceLists.organizationId), eq(units.id, unitId)),
    )
    .where(
      and(
        eq(priceLists.organizationId, organizationId),
        eq(priceLists.projectId, projectId),
        eq(priceLists.status, 'approved'),
      ),
    )
    .orderBy(desc(priceLists.effectiveFrom), desc(priceLists.id))
  return rows
}

const createdBy = alias(users, 'unit_created_by')

function unitReadOnly(
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>,
  archivedAt: Date | null,
): UnitDetail['readOnly'] {
  const project = readOnlyReason(p)
  if (project === 'archived') return 'project_archived'
  if (project === 'entity_archived') return 'entity_archived'
  return archivedAt ? 'archived' : null
}

/** The unit sheet and page. */
export async function unitDetail(
  ctx: ReadCtx & Pick<ServiceContext, 'user'>,
  id: string,
  today: string = lagosTodayIso(),
): Promise<UnitDetail> {
  const projectId = await projectIdOf(ctx.db, ctx, units, id)
  const p = await loadProject(ctx.db, ctx, projectId)
  const [[u], history, block, saleState] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          unit: units,
          areaName: unitArea.name,
          typeName: unitTypes.name,
          createdByName: createdBy.name,
        })
        .from(units)
        .innerJoin(
          unitTypes,
          and(
            eq(unitTypes.organizationId, units.organizationId),
            eq(unitTypes.id, units.unitTypeId),
          ),
        )
        .leftJoin(
          unitArea,
          and(eq(unitArea.organizationId, units.organizationId), eq(unitArea.id, units.areaId)),
        )
        .innerJoin(createdBy, eq(createdBy.id, units.createdByUserId))
        .where(and(eq(units.organizationId, ctx.organizationId), eq(units.id, id))),
    () => priceHistory(ctx.db, ctx.organizationId, p.id, id),
    () => projectBlock(ctx.db, ctx, p.id),
    () => unitSaleState(ctx.db, ctx, id),
  ])
  if (!u) throw new Error('unit in scope is gone')
  const unit = u.unit
  const lists = history.map((h) => ({ ...h, status: 'approved' as const }))
  const current = currentList(lists, today)
  const readOnly = unitReadOnly(p, unit.archivedAt)
  const perms = ctx.member.permissions
  const projectWritable = readOnlyReason(p) === null
  const live = unit.archivedAt === null
  const unsold = unit.status === 'available' || unit.status === 'not_released'
  const canEdit = projectWritable && live && hasPermission(perms, 'sales', 'edit')
  const canDelete = projectWritable && hasPermission(perms, 'sales', 'delete')
  const saleRefusal = (what: 'held back' | 'archived') =>
    unsold ? undefined : hasSaleConflict(unit.number, what).message
  return {
    id: unit.id,
    number: unit.number,
    project: { id: p.id, name: p.name },
    area: unit.areaId && u.areaName ? { id: unit.areaId, name: u.areaName } : null,
    type: { id: unit.unitTypeId, name: u.typeName },
    sizeSqm: unit.sizeSqm,
    status: unit.status,
    listPrice: current?.price ?? null,
    priceSource: current?.source ?? null,
    blocked: unit.status === 'available' && block.block !== null,
    archivedAt: unit.archivedAt?.toISOString() ?? null,
    notes: unit.notes,
    version: unit.version,
    createdAt: unit.createdAt.toISOString(),
    createdBy: { name: u.createdByName },
    priceHistory: lists.map((l) => ({
      listId: l.id,
      name: l.name,
      effectiveFrom: l.effectiveFrom,
      phase: listPhase(l, lists, today) ?? 'superseded',
      price: l.price,
      source: l.source,
    })),
    block: block.block,
    needsParcel: block.needsParcel,
    currentList: current
      ? { id: current.id, name: current.name, effectiveFrom: current.effectiveFrom }
      : null,
    can: {
      edit: canEdit,
      release: canEdit && unit.status === 'not_released',
      holdBack: canEdit && unit.status === 'available',
      archive: canDelete && live && unsold,
      restore: canDelete && !live,
    },
    refusals: {
      ...(saleRefusal('held back') && { holdBack: saleRefusal('held back') }),
      ...(saleRefusal('archived') && { archive: saleRefusal('archived') }),
    },
    readOnly,
    ...saleState,
  }
}

/** A unit as a list row (archive and restore answer with it). */
export async function unitRowOf(
  ctx: ReadCtx & Pick<ServiceContext, 'user'>,
  id: string,
  today = lagosTodayIso(),
): Promise<UnitRow> {
  const d = await unitDetail(ctx, id, today)
  return {
    id: d.id,
    number: d.number,
    project: d.project,
    area: d.area,
    type: d.type,
    sizeSqm: d.sizeSqm,
    status: d.status,
    listPrice: d.listPrice,
    blocked: d.blocked,
    archivedAt: d.archivedAt,
  }
}

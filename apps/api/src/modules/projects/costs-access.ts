import type { MaterialGroup } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { boqItems, materials, projectAreas, projectPhases, projects } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { projectScope } from './project-access'

// Who may reach which material, BoQ item, phase and area (plan §6). Materials are
// organization-wide; a BoQ item, phase or area is reached through its project's scope, so one
// outside it is NOT_FOUND, whatever the id.

type OrgCtx = Pick<ServiceContext, 'organizationId'>
type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

export type MaterialRecord = {
  id: string
  name: string
  unit: string
  group: MaterialGroup
  version: number
  archivedAt: Date | null
}

const materialColumns = {
  id: materials.id,
  name: materials.name,
  unit: materials.unit,
  group: materials.group,
  version: materials.version,
  archivedAt: materials.archivedAt,
}

/**
 * A material of this organization, or NOT_FOUND. `share` keeps its unit and archive state still
 * while a rate or link is written against it; `update` is for changing the material itself.
 */
export async function loadMaterial(
  db: DbOrTx,
  ctx: OrgCtx,
  id: string,
  options: { lock?: 'share' | 'update' } = {},
): Promise<MaterialRecord> {
  const query = db
    .select(materialColumns)
    .from(materials)
    .where(and(eq(materials.organizationId, ctx.organizationId), eq(materials.id, id)))
  const [row] = options.lock ? await query.for(options.lock) : await query
  if (!row) throw notFound()
  return row
}

export function materialArchivedConflict(name: string) {
  return conflict('material_archived', `${name} is archived. Restore it to use it again.`)
}

/**
 * A link from an item in `unit` to the material: it must be live and priced in the same unit
 * (question 11), else "Cement 42.5R is priced per bag; this item is in tonnes.".
 */
export function assertSameUnit(material: MaterialRecord, unit: string): void {
  if (material.unit.toLowerCase() === unit.toLowerCase()) return
  throw conflict(
    'unit_mismatch',
    `${material.name} is priced per ${material.unit}; this item is in ${unit}.`,
  )
}

export function assertLinkable(material: MaterialRecord, unit: string): void {
  if (material.archivedAt) throw materialArchivedConflict(material.name)
  assertSameUnit(material, unit)
}

/** One of the project's phases, or NOT_FOUND. */
export async function loadPhase(
  db: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
  phaseId: string,
): Promise<{ id: string; phase: (typeof projectPhases.$inferSelect)['phase'] }> {
  const [row] = await db
    .select({ id: projectPhases.id, phase: projectPhases.phase })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, projectId),
        eq(projectPhases.id, phaseId),
      ),
    )
  if (!row) throw notFound()
  return row
}

/** One of the project's live areas, or NOT_FOUND (an archived area takes no new items). */
export async function loadArea(
  db: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
  areaId: string,
): Promise<{ id: string; name: string }> {
  const [row] = await db
    .select({ id: projectAreas.id, name: projectAreas.name, archivedAt: projectAreas.archivedAt })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, ctx.organizationId),
        eq(projectAreas.projectId, projectId),
        eq(projectAreas.id, areaId),
      ),
    )
  if (!row) throw notFound()
  // Its own reason, so Undo of a removed item can bring it back without the area knowingly.
  if (row.archivedAt) {
    throw conflict(
      'area_archived',
      `${row.name} was removed from this project. Choose another area.`,
    )
  }
  return { id: row.id, name: row.name }
}

/** The project a BoQ item belongs to, when that project is in scope; else NOT_FOUND. */
export async function itemProjectId(db: DbOrTx, ctx: ScopeCtx, itemId: string): Promise<string> {
  const [row] = await db
    .select({ projectId: boqItems.projectId })
    .from(boqItems)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, boqItems.organizationId),
        eq(projects.id, boqItems.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(boqItems.id, itemId)))
  if (!row) throw notFound()
  return row.projectId
}

export type ItemRecord = typeof boqItems.$inferSelect

/** The item, locked for update; the caller holds its project's lock first. */
export async function lockItem(
  db: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
  itemId: string,
): Promise<ItemRecord> {
  const [row] = await db
    .select()
    .from(boqItems)
    .where(
      and(
        eq(boqItems.organizationId, ctx.organizationId),
        eq(boqItems.projectId, projectId),
        eq(boqItems.id, itemId),
      ),
    )
    .for('update')
  if (!row) throw notFound()
  return row
}

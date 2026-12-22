import { MAX_PROJECT_AREAS } from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { projectAreas, projects } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type ProjectRecord, projectTarget } from '@/modules/projects/project-access'

// Blocks are the project's areas (plan §2, question 4). Bulk create and unit edit match a block by
// name, ignoring case, among the project's live areas; a new name is created in the same
// transaction under Projects' rules (≤ 50, 1–40 characters, not "Site-wide": the schema and the
// table's checks). Creating one is a project change: it bumps projects.version and is audited as
// projects.project.updated, so a PM's Edit project opened earlier gets the stale message naming
// who added it, instead of archiving the new block.

export type AreaRef = { id: string; name: string }

/** The project's live areas in their order. */
export async function liveAreas(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
): Promise<(AreaRef & { sortOrder: number })[]> {
  return db
    .select({ id: projectAreas.id, name: projectAreas.name, sortOrder: projectAreas.sortOrder })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, organizationId),
        eq(projectAreas.projectId, projectId),
        isNull(projectAreas.archivedAt),
      ),
    )
    .orderBy(asc(projectAreas.sortOrder), asc(projectAreas.id))
}

/** Which of `names` the project has (by lower-case name), and which would be new (first spelling). */
export function matchAreas(
  live: readonly AreaRef[],
  names: readonly string[],
): { found: Map<string, AreaRef>; missing: string[] } {
  const found = new Map<string, AreaRef>()
  const byKey = new Map(live.map((a) => [a.name.toLowerCase(), a]))
  const missing: string[] = []
  for (const raw of names) {
    const name = raw.trim()
    const key = name.toLowerCase()
    const area = byKey.get(key)
    if (area) found.set(key, area)
    else if (!missing.some((m) => m.toLowerCase() === key)) missing.push(name)
  }
  return { found, missing }
}

export function tooManyAreas() {
  return badRequest(
    'too_many_areas',
    `A project has up to ${MAX_PROJECT_AREAS} blocks or areas. Use one it already has.`,
  )
}

/**
 * The areas named, created where new, as a map from lower-case name to area. The caller holds
 * the project's lock (so a PM's edit can't interleave) and has checked it's writable.
 */
export async function ensureAreas(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: ProjectRecord,
  names: readonly string[],
): Promise<Map<string, AreaRef>> {
  const live = await liveAreas(tx, ctx.organizationId, project.id)
  const { found, missing } = matchAreas(live, names)
  if (missing.length === 0) return found
  if (live.length + missing.length > MAX_PROJECT_AREAS) throw tooManyAreas()
  const nextOrder = live.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1
  const added = await tx
    .insert(projectAreas)
    .values(
      missing.map((name, i) => ({
        organizationId: ctx.organizationId,
        projectId: project.id,
        name,
        sortOrder: nextOrder + i,
      })),
    )
    .returning({ id: projectAreas.id, name: projectAreas.name })
  for (const a of added) found.set(a.name.toLowerCase(), a)
  await tx
    .update(projects)
    .set({ version: sql`${projects.version} + 1` })
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, project.id)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.project.updated',
    actor: actorOf(ctx),
    target: projectTarget(project),
    before: { areas: live.map((a) => a.name) },
    after: { areas: [...live.map((a) => a.name), ...added.map((a) => a.name)] },
    metadata: { entityId: project.entityId, by: 'sales' },
  })
  return found
}

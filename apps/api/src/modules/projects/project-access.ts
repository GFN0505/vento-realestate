import type { ProjectStatus, ProjectType } from '@vento/shared'
import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { auditEvents, entities, projects } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'

// Who may see and change which project (plan §2, decision 0030). Every Projects query goes
// through projectScope, which narrows by project limits here and nowhere else. A project
// outside it is NOT_FOUND, whatever the id, and so are its phases, milestones, links and files.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** This organization's projects within the member's companies and, when limited, projects. */
export function projectScope(ctx: ScopeCtx): SQL {
  const limit = ctx.member.projectIds
  return and(
    eq(projects.organizationId, ctx.organizationId),
    entityScope(ctx.member, projects.entityId),
    limit === null ? undefined : limit.length ? inArray(projects.id, limit) : sql`false`,
  ) as SQL
}

/** projectScope for a row already loaded (counted-not-named lists such as a parcel's projects). */
export function inProjectScope(
  member: { entityIds: readonly string[] | null; projectIds: readonly string[] | null },
  project: { id: string; entityId: string },
): boolean {
  if (member.entityIds !== null && !member.entityIds.includes(project.entityId)) return false
  return member.projectIds === null || member.projectIds.includes(project.id)
}

/** Joins a project to its company (same organization by the composite key). */
export const projectEntityJoin = and(
  eq(entities.organizationId, projects.organizationId),
  eq(entities.id, projects.entityId),
)

export type ProjectRecord = {
  id: string
  entityId: string
  entityName: string
  entityArchived: boolean
  name: string
  type: ProjectType
  status: ProjectStatus
  state: string
  lga: string
  area: string | null
  plannedStartOn: string | null
  plannedHandoverOn: string | null
  plannedUnits: number | null
  managerMemberId: string | null
  progressPercent: string
  version: number
  planVersion: number
  archivedAt: Date | null
  updatedAt: Date
  /** Slice 3: when the original budget was kept; null until then. */
  budgetBaselinedAt: Date | null
}

export const projectColumns = {
  id: projects.id,
  entityId: projects.entityId,
  entityName: entities.name,
  entityArchived: sql<boolean>`${entities.status} = 'archived'`,
  name: projects.name,
  type: projects.type,
  status: projects.status,
  state: projects.state,
  lga: projects.lga,
  area: projects.area,
  plannedStartOn: projects.plannedStartOn,
  plannedHandoverOn: projects.plannedHandoverOn,
  plannedUnits: projects.plannedUnits,
  managerMemberId: projects.managerMemberId,
  progressPercent: projects.progressPercent,
  version: projects.version,
  planVersion: projects.planVersion,
  archivedAt: projects.archivedAt,
  updatedAt: projects.updatedAt,
  budgetBaselinedAt: projects.budgetBaselinedAt,
}

/**
 * A project in scope, or NOT_FOUND. `lock` takes the project row `for update` and then its
 * company `for share`: every write under a project locks it first (then its company, parcels FOR
 * SHARE, phases, milestones), so changes to one project run one at a time and none commits while
 * its company is being archived. Archiving a company locks the organization and then the company
 * FOR UPDATE and never touches a project. A project write either takes no organization lock, or
 * (a BoQ change run by its last approval, decision 0038) takes it first, before the request and
 * the project: approvals.decide locks the organization, then the request, then the project and
 * its company. Both orders take the organization before the company, so they can't cross.
 */
export async function loadProject(
  db: DbOrTx,
  ctx: ScopeCtx,
  id: string,
  /** `no key update`: a decision that only serialises on the project (Accept, Decline). */
  options: { lock?: boolean | 'no key update' } = {},
): Promise<ProjectRecord> {
  const query = db
    .select(projectColumns)
    .from(projects)
    .innerJoin(entities, projectEntityJoin)
    .where(and(projectScope(ctx), eq(projects.id, id)))
  if (!options.lock) {
    const [row] = await query
    if (!row) throw notFound()
    return row
  }
  const strength = options.lock === 'no key update' ? 'no key update' : 'update'
  const [row] = await query.for(strength, { of: projects })
  if (!row) throw notFound()
  // A second statement because Drizzle takes one locking clause per select. Its fresh snapshot
  // reads the company as committed once the lock is ours, so an archive that won is seen.
  const [company] = await db
    .select({ archived: sql<boolean>`${entities.status} = 'archived'` })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, row.entityId)))
    .for('share')
  return { ...row, entityArchived: company?.archived ?? row.entityArchived }
}

/** Archived projects and projects of an archived company are read-only. */
export function readOnlyReason(
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>,
): 'archived' | 'entity_archived' | null {
  if (p.archivedAt) return 'archived'
  return p.entityArchived ? 'entity_archived' : null
}

export function entityArchivedConflict(entityName: string) {
  return conflict(
    'entity_archived',
    `${entityName} is archived. Restore the company to change this project.`,
  )
}

/** CONFLICT `project_archived` / `entity_archived`, or nothing (the 0028 trigger backs it up). */
export function assertWritable(
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived' | 'entityName'>,
): void {
  const reason = readOnlyReason(p)
  if (reason === 'archived') {
    throw conflict('project_archived', 'This project is archived. Restore it to change it.')
  }
  if (reason === 'entity_archived') throw entityArchivedConflict(p.entityName)
}

/** The events that move a project's `version` (its details). */
export const VERSION_EVENTS = [
  'projects.project.created',
  'projects.project.updated',
  'projects.project.status_changed',
  'projects.project.archived',
  'projects.project.restored',
] as const

/** The events that move `plan_version` (phases, milestones, progress). */
export const PLAN_EVENTS = [
  'projects.project.created',
  'projects.phases.changed',
  'projects.progress.updated',
  'projects.milestone.created',
  'projects.milestone.updated',
  'projects.milestone.removed',
  'projects.milestone.done',
  'projects.milestone.undone',
] as const

/**
 * Who last changed the project (or its plan, with PLAN_EVENTS), from its audit trail, named as
 * the audit log names people ("Someone" when the trail doesn't say).
 */
export async function lastChangedBy(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  events: readonly string[] = VERSION_EVENTS,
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
        eq(auditEvents.targetType, 'project'),
        eq(auditEvents.targetId, projectId),
        inArray(auditEvents.action, [...events]),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}

const STALE_VERBS = {
  project: 'changed this project',
  plan: 'changed the plan',
  progress: 'updated progress',
} as const

export function staleConflict(name: string, what: keyof typeof STALE_VERBS) {
  return conflict(
    'stale',
    `${name} ${STALE_VERBS[what]} a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

/** CONFLICT `stale` naming who saved, when the version isn't the one the sheet loaded. */
export async function assertFresh(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  p: Pick<ProjectRecord, 'id' | 'version' | 'planVersion'>,
  expected: { version?: number; planVersion?: number },
  what: keyof typeof STALE_VERBS,
): Promise<void> {
  if (expected.version !== undefined && expected.version !== p.version) {
    throw staleConflict(await lastChangedBy(db, ctx.organizationId, p.id), what)
  }
  if (expected.planVersion !== undefined && expected.planVersion !== p.planVersion) {
    throw staleConflict(await lastChangedBy(db, ctx.organizationId, p.id, PLAN_EVENTS), what)
  }
}

/** The project as an audit target: every project event points here (one index for Activity). */
export function projectTarget(p: Pick<ProjectRecord, 'id' | 'name'>) {
  return { type: 'project', id: p.id, label: p.name }
}

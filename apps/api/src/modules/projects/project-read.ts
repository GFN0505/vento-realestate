import {
  behindByPoints,
  currentPhaseOf,
  FILE_KINDS,
  hasPermission,
  inPhaseOrder,
  lagosTodayIso,
  milestoneDaysLate,
  milestoneStatus,
  type NigerianState,
  nextStatuses,
  type ProjectDetail,
  type ProjectPhase,
  type ProjectRow,
  phasePlannedPercent,
  plannedPercent,
  scheduleOf,
  sumMoney,
  unweightedPhases,
  weighsByBudget,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  entities,
  files,
  members,
  milestoneEvidence,
  projectAreas,
  projectMilestones,
  projectPhases,
  projects,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { actorFor, actorStandingOf } from '@/modules/audit/audit-read.service'
import { projectUnitTotals } from '@/modules/sales/project-units'
import { NO_COST, type PhaseCost, phaseCosts } from './phase-costs'
import {
  loadProject,
  type ProjectRecord,
  projectColumns,
  projectEntityJoin,
  projectScope,
  readOnlyReason,
} from './project-access'
import { parcelPart } from './project-parcels-read'
import { daysBehindSql, projectBudgetSql } from './project-progress-sql'

// How projects read (plan §4): the list row and the project page. Batched by project ids, never
// one query per project. "Today" is Lagos's.

export type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

type PhaseFact = {
  projectId: string
  id: string
  phase: ProjectPhase
  plannedStartOn: string | null
  plannedEndOn: string | null
  actualStartOn: string | null
  actualEndOn: string | null
  percentComplete: number
  /** Slice 3: its BoQ total; weighs it once the project's BoQ total is above 0. */
  budget: string
  originalBudget: string | null
}

/** Every phase of these projects. */
export async function phasesOf(
  db: DbOrTx,
  organizationId: string,
  projectIds: readonly string[],
): Promise<Map<string, PhaseFact[]>> {
  const out = new Map<string, PhaseFact[]>()
  if (projectIds.length === 0) return out
  const rows = await db
    .select({
      projectId: projectPhases.projectId,
      id: projectPhases.id,
      phase: projectPhases.phase,
      plannedStartOn: projectPhases.plannedStartOn,
      plannedEndOn: projectPhases.plannedEndOn,
      actualStartOn: projectPhases.actualStartOn,
      actualEndOn: projectPhases.actualEndOn,
      percentComplete: projectPhases.percentComplete,
      budget: projectPhases.budget,
      originalBudget: projectPhases.originalBudget,
    })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, organizationId),
        inArray(projectPhases.projectId, [...projectIds]),
      ),
    )
  for (const r of rows) out.set(r.projectId, [...(out.get(r.projectId) ?? []), r])
  for (const [k, v] of out) out.set(k, inPhaseOrder(v))
  return out
}

type NextFact = { id: string; name: string; plannedOn: string; forecastOn: string }

/** Each project's undone milestone with the earliest forecast (one DISTINCT ON query). */
async function nextMilestones(
  db: DbOrTx,
  organizationId: string,
  projectIds: readonly string[],
): Promise<Map<string, NextFact>> {
  if (projectIds.length === 0) return new Map()
  const rows = await db
    .selectDistinctOn([projectMilestones.projectId], {
      projectId: projectMilestones.projectId,
      id: projectMilestones.id,
      name: projectMilestones.name,
      plannedOn: projectMilestones.plannedOn,
      forecastOn: projectMilestones.forecastOn,
    })
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.organizationId, organizationId),
        inArray(projectMilestones.projectId, [...projectIds]),
        isNull(projectMilestones.doneOn),
      ),
    )
    .orderBy(
      projectMilestones.projectId,
      asc(projectMilestones.forecastOn),
      asc(projectMilestones.plannedOn),
      asc(projectMilestones.id),
    )
  return new Map(rows.map(({ projectId, ...m }) => [projectId, m]))
}

/** The list row's columns: the record, the manager's name, the most overdue days and budget. */
export function rowColumns(today: string) {
  return {
    ...projectColumns,
    managerName: users.name,
    daysBehind: daysBehindSql(today),
    budget: projectBudgetSql,
  }
}

/** Projects with their company and manager, ready for rowColumns. */
export function rowQuery(db: DbOrTx, today: string) {
  return db
    .select(rowColumns(today))
    .from(projects)
    .innerJoin(entities, projectEntityJoin)
    .leftJoin(
      members,
      and(
        eq(members.organizationId, projects.organizationId),
        eq(members.id, projects.managerMemberId),
      ),
    )
    .leftJoin(users, eq(users.id, members.userId))
}

export type RowRecord = ProjectRecord & {
  managerName: string | null
  daysBehind: number | null
  budget: string
}

export type RowFacts = {
  phases: Map<string, PhaseFact[]>
  next: Map<string, NextFact>
}

export async function rowFacts(
  db: DbOrTx,
  organizationId: string,
  ids: readonly string[],
): Promise<RowFacts> {
  const [phases, next] = await runQueries(db, [
    () => phasesOf(db, organizationId, ids),
    () => nextMilestones(db, organizationId, ids),
  ])
  return { phases, next }
}

/** BoQ and budget are available to the organization: the budget fields are filled. */
export const costsOn = (ctx: Pick<ServiceContext, 'features'>): boolean =>
  ctx.features.has('projects.costs')

export function toProjectRow(
  p: RowRecord,
  facts: RowFacts,
  today: string,
  withCosts: boolean,
): ProjectRow {
  const phases = facts.phases.get(p.id) ?? []
  const planned = plannedPercent(phases, today)
  const next = facts.next.get(p.id)
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    status: p.status,
    entity: { id: p.entityId, name: p.entityName },
    location: { state: p.state as NigerianState, lga: p.lga, area: p.area },
    currentPhase: currentPhaseOf(phases),
    progressPercent: p.progressPercent,
    plannedPercent: planned,
    schedule: {
      // Same rule as behindSql: a late milestone, or 10 points behind plan.
      behind: p.daysBehind !== null || behindByPoints(p.progressPercent, planned),
      daysBehind: p.daysBehind,
    },
    nextMilestone: next
      ? { ...next, status: milestoneStatus({ ...next, doneOn: null }, today) }
      : null,
    manager: p.managerName ? { name: p.managerName } : null,
    plannedHandoverOn: p.plannedHandoverOn,
    archivedAt: p.archivedAt?.toISOString() ?? null,
    budget: withCosts ? p.budget : null,
  }
}

/** One project's row (after an archive or restore). */
export async function projectRow(db: DbOrTx, ctx: ReadCtx, id: string): Promise<ProjectRow> {
  const today = lagosTodayIso()
  const [row] = await rowQuery(db, today).where(and(projectScope(ctx), eq(projects.id, id)))
  if (!row) throw notFound()
  return toProjectRow(row, await rowFacts(db, ctx.organizationId, [id]), today, costsOn(ctx))
}

async function milestonesOf(db: DbOrTx, organizationId: string, projectId: string) {
  return db
    .select({
      id: projectMilestones.id,
      phaseId: projectMilestones.phaseId,
      name: projectMilestones.name,
      plannedOn: projectMilestones.plannedOn,
      forecastOn: projectMilestones.forecastOn,
      doneOn: projectMilestones.doneOn,
      doneByUserId: projectMilestones.doneByUserId,
      doneByName: users.name,
      doneByStanding: actorStandingOf(
        projectMilestones.doneByUserId,
        projectMilestones.organizationId,
      ),
    })
    .from(projectMilestones)
    .leftJoin(users, eq(users.id, projectMilestones.doneByUserId))
    .where(
      and(
        eq(projectMilestones.organizationId, organizationId),
        eq(projectMilestones.projectId, projectId),
      ),
    )
    .orderBy(asc(projectMilestones.plannedOn), asc(projectMilestones.id))
}

type Evidence = ProjectDetail['milestones'][number]['evidence'][number]

const kindOf = (contentType: string | null): string =>
  Object.entries(FILE_KINDS).find(([, k]) => k.contentType === contentType)?.[0] ?? 'file'

async function evidenceOf(
  db: DbOrTx,
  organizationId: string,
  milestoneIds: readonly string[],
): Promise<Map<string, Evidence[]>> {
  const out = new Map<string, Evidence[]>()
  if (milestoneIds.length === 0) return out
  const rows = await db
    .select({
      milestoneId: milestoneEvidence.milestoneId,
      fileId: milestoneEvidence.fileId,
      name: files.originalName,
      contentType: files.contentType,
    })
    .from(milestoneEvidence)
    .innerJoin(
      files,
      and(
        eq(files.organizationId, milestoneEvidence.organizationId),
        eq(files.id, milestoneEvidence.fileId),
      ),
    )
    .where(
      and(
        eq(milestoneEvidence.organizationId, organizationId),
        inArray(milestoneEvidence.milestoneId, [...milestoneIds]),
      ),
    )
    .orderBy(asc(milestoneEvidence.createdAt), asc(milestoneEvidence.id))
  for (const r of rows) {
    const item = { fileId: r.fileId, name: r.name, kind: kindOf(r.contentType) }
    out.set(r.milestoneId, [...(out.get(r.milestoneId) ?? []), item])
  }
  return out
}

async function areasOf(db: DbOrTx, organizationId: string, projectId: string) {
  return db
    .select({ id: projectAreas.id, name: projectAreas.name })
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

async function managerOf(db: DbOrTx, organizationId: string, memberId: string | null) {
  if (!memberId) return null
  const [row] = await db
    .select({ memberId: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, organizationId), eq(members.id, memberId)))
  return row ?? null
}

/**
 * The project page: facts, phases, milestones, parcels and banners (Land's rule, read now), and
 * what the viewer may do. Outside a transaction the reads run at once on the pool.
 */
export async function projectDetail(db: DbOrTx, ctx: ReadCtx, id: string): Promise<ProjectDetail> {
  const today = lagosTodayIso()
  const p = await loadProject(db, ctx, id)
  const org = ctx.organizationId
  // Sales' units replace planned units in the header once there are any (Sales slice 1).
  const seesUnits =
    ctx.features.has('sales') && hasPermission(ctx.member.permissions, 'sales', 'view')
  const [phases, milestones, areas, manager, parcels, costs, unitTotals] = await runQueries(db, [
    async (): Promise<PhaseFact[]> => (await phasesOf(db, org, [id])).get(id) ?? [],
    () => milestonesOf(db, org, id),
    () => areasOf(db, org, id),
    () => managerOf(db, org, p.managerMemberId),
    () => parcelPart(db, ctx, p),
    // Slice 4's facts: committed and actual through the costs seam (₦0 without purchasing).
    () =>
      costsOn(ctx) ? phaseCosts(db, ctx, [id]) : Promise.resolve(new Map<string, PhaseCost>()),
    async () => (seesUnits ? projectUnitTotals(db, org, id) : null),
  ])
  const evidence = await evidenceOf(
    db,
    org,
    milestones.map((m) => m.id),
  )
  const order = new Map(phases.map((ph, i) => [ph.id, i]))
  const sorted = [...milestones].sort(
    (a, b) => (order.get(a.phaseId) ?? 99) - (order.get(b.phaseId) ?? 99),
  )
  const planned = plannedPercent(phases, today)
  const schedule = scheduleOf(
    { projectPercent: p.progressPercent, plannedPercent: planned },
    milestones,
    today,
  )
  const next = milestones
    .filter((m) => !m.doneOn)
    .sort(
      (a, b) => a.forecastOn.localeCompare(b.forecastOn) || a.plannedOn.localeCompare(b.plannedOn),
    )[0]
  const perms = ctx.member.permissions
  const canEdit = hasPermission(perms, 'projects', 'edit')
  const readOnly = readOnlyReason(p)
  const withCosts = costsOn(ctx)
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    status: p.status,
    entity: { id: p.entityId, name: p.entityName },
    location: { state: p.state as NigerianState, lga: p.lga, area: p.area },
    currentPhase: currentPhaseOf(phases),
    progressPercent: p.progressPercent,
    plannedPercent: planned,
    schedule,
    nextMilestone: next
      ? {
          id: next.id,
          name: next.name,
          plannedOn: next.plannedOn,
          forecastOn: next.forecastOn,
          status: milestoneStatus(next, today),
        }
      : null,
    manager,
    plannedHandoverOn: p.plannedHandoverOn,
    archivedAt: p.archivedAt?.toISOString() ?? null,
    version: p.version,
    planVersion: p.planVersion,
    plannedStartOn: p.plannedStartOn,
    plannedUnits: p.plannedUnits,
    units: unitTotals && unitTotals.total > 0 ? unitTotals : null,
    areas,
    phases: phases.map((ph) => ({
      id: ph.id,
      phase: ph.phase,
      plannedStartOn: ph.plannedStartOn,
      plannedEndOn: ph.plannedEndOn,
      actualStartOn: ph.actualStartOn,
      actualEndOn: ph.actualEndOn,
      percentComplete: ph.percentComplete,
      plannedPercentToday: phasePlannedPercent(ph, today),
      budget: withCosts ? ph.budget : null,
    })),
    milestones: sorted.map((m) => ({
      id: m.id,
      phaseId: m.phaseId,
      name: m.name,
      plannedOn: m.plannedOn,
      forecastOn: m.forecastOn,
      doneOn: m.doneOn,
      doneBy:
        m.doneByName && m.doneByStanding
          ? {
              name: actorFor({
                actorUserId: m.doneByUserId,
                actorName: m.doneByName,
                actorStanding: m.doneByStanding,
              }).name,
            }
          : null,
      status: milestoneStatus(m, today),
      daysLate: milestoneDaysLate(m, today),
      afterHandover: Boolean(p.plannedHandoverOn && m.forecastOn > p.plannedHandoverOn),
      evidence: evidence.get(m.id) ?? [],
    })),
    parcels: parcels.parcels,
    banners: parcels.banners,
    can: {
      edit: canEdit,
      delete: hasPermission(perms, 'projects', 'delete'),
      linkParcels: canEdit && ctx.features.has('land') && hasPermission(perms, 'land', 'view'),
      changeStatus: canEdit,
    },
    nextStatuses: readOnly || !canEdit ? [] : nextStatuses(p.status, phases),
    readOnly,
    budget: withCosts ? sumMoney(phases.map((ph) => ph.budget)) : null,
    costs: withCosts ? costsPart(p, phases, costs) : null,
  }
}

/** The project's budget facts: total, original total once kept, and how phases weigh. */
function costsPart(
  p: Pick<ProjectRecord, 'budgetBaselinedAt'>,
  phases: readonly PhaseFact[],
  costs: ReadonlyMap<string, PhaseCost>,
): NonNullable<ProjectDetail['costs']> {
  const baselined = p.budgetBaselinedAt !== null
  const sum = (k: keyof PhaseCost) => sumMoney(phases.map((ph) => (costs.get(ph.id) ?? NO_COST)[k]))
  return {
    committed: sum('committed'),
    actual: sum('actual'),
    budget: sumMoney(phases.map((ph) => ph.budget)),
    originalTotal: baselined ? sumMoney(phases.map((ph) => ph.originalBudget ?? '0.00')) : null,
    baselinedAt: p.budgetBaselinedAt?.toISOString() ?? null,
    weightedBy: weighsByBudget(phases) ? 'budget' : 'default',
    unweightedPhases: unweightedPhases(phases),
  }
}

import {
  canMoveStatus,
  findLga,
  inPhaseOrder,
  isOpenProject,
  type NigerianState,
  PHASE_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUSES,
  type ProjectDetail,
  type ProjectRow,
  type ProjectStatus,
  statusNeedsDates,
  type updateProjectInput,
} from '@vento/shared'
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { companiesMoved, projectHolderCompanies } from '@/access/effective-limits'
import type { DbOrTx } from '@/db/client'
import {
  members,
  projectAreas,
  projectMilestones,
  projectPhases,
  projects,
  users,
} from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadActiveEntity } from '@/modules/land/land-access'
import { turnOffLinksFor } from '@/modules/sales/price-sheet-links'
import { areaUnitCounts } from '@/modules/sales/project-units'
import { assertWithinLimit } from '@/platform/limits'
import { baselineOnConstruction } from './budget-writes'
import { hasPos, openPoOn, projectHasPos, projectHasPosRace } from './costed'
import {
  assertFresh,
  assertWritable,
  entityArchivedConflict,
  loadProject,
  type ProjectRecord,
  projectTarget,
} from './project-access'
import { assertManager } from './project-manager'
import { projectDetail, projectRow } from './project-read'
import { assertLinkedParcelsLive, assertNameFree, nameRace } from './project-writes'

// Edit, status, archive and restore (plan §2, §4). Every write locks the project first.

type UpdateInput = z.output<typeof updateProjectInput>
type Change = { column: Partial<typeof projects.$inferInsert>; before: unknown; after: unknown }

const dayText = (iso: string) => formatDate(new Date(`${iso}T12:00:00Z`))

function lgaIn(state: NigerianState, lga: string): string {
  const found = findLga(state, lga)
  if (!found) throw badRequest('lga_not_in_state', `Pick an LGA in ${state}.`)
  return found
}

/** The dates after the edit: both or neither, and both once the project has left planning. */
function datesAfter(p: ProjectRecord, input: UpdateInput) {
  const start = input.plannedStartOn !== undefined ? input.plannedStartOn : p.plannedStartOn
  const end = input.plannedHandoverOn !== undefined ? input.plannedHandoverOn : p.plannedHandoverOn
  if ((start === null) !== (end === null) || (start === null && p.status !== 'planning')) {
    throw badRequest('dates_incomplete', 'Enter both the planned start and the planned handover.')
  }
  if (start && end && start > end) {
    throw badRequest('dates_incomplete', 'Enter a handover date on or after the start.')
  }
  return { start, end }
}

/** CONFLICT `phases_outside_dates` naming the first phase or milestone the new dates would leave out. */
async function assertPlanInside(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  start: string | null,
  end: string | null,
): Promise<void> {
  const phases = await tx
    .select({
      phase: projectPhases.phase,
      plannedStartOn: projectPhases.plannedStartOn,
      plannedEndOn: projectPhases.plannedEndOn,
    })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, projectId),
      ),
    )
  for (const ph of inPhaseOrder(phases)) {
    if (!ph.plannedStartOn || !ph.plannedEndOn) continue
    const label = PHASE_LABELS[ph.phase]
    if (!start || ph.plannedStartOn < start) {
      throw conflict(
        'phases_outside_dates',
        `${label} starts on ${dayText(ph.plannedStartOn)}, before the new planned start. Move it first.`,
      )
    }
    if (!end || ph.plannedEndOn > end) {
      throw conflict(
        'phases_outside_dates',
        `${label} ends on ${dayText(ph.plannedEndOn)}, after the new planned handover. Move it first.`,
      )
    }
  }
  const [outside] = await tx
    .select({ name: projectMilestones.name, plannedOn: projectMilestones.plannedOn })
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.organizationId, ctx.organizationId),
        eq(projectMilestones.projectId, projectId),
        start && end
          ? sql`(${projectMilestones.plannedOn} < ${start} or ${projectMilestones.plannedOn} > ${end})`
          : undefined,
      ),
    )
    .orderBy(asc(projectMilestones.plannedOn))
    .limit(1)
  if (outside) {
    throw conflict(
      'phases_outside_dates',
      `${outside.name} is planned for ${dayText(outside.plannedOn)}, outside the new dates. Move it first.`,
    )
  }
}

async function managerName(tx: DbOrTx, ctx: ServiceContext, memberId: string | null) {
  if (!memberId) return null
  const [row] = await tx
    .select({ name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, ctx.organizationId), eq(members.id, memberId)))
  return row?.name ?? null
}

/** What the input changes, column by column, with the words the audit trail keeps. */
async function changesOf(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  input: UpdateInput,
): Promise<Record<string, Change>> {
  const out: Record<string, Change> = {}
  const set = (key: string, column: Change['column'], before: unknown, after: unknown) => {
    if (before !== after) out[key] = { column, before, after }
  }
  if (input.name !== undefined && input.name !== p.name) {
    await assertNameFree(tx, ctx, input.name, p.id)
    set('name', { name: input.name }, p.name, input.name)
  }
  if (input.type !== undefined) set('type', { type: input.type }, p.type, input.type)
  if (input.state !== undefined || input.lga !== undefined) {
    const state = (input.state ?? p.state) as NigerianState
    const lga = lgaIn(state, input.lga ?? p.lga)
    set('state', { state }, p.state, state)
    set('lga', { lga }, p.lga, lga)
  }
  if (input.area !== undefined) set('area', { area: input.area }, p.area, input.area)
  let entity = { id: p.entityId, name: p.entityName }
  if (input.entityId !== undefined && input.entityId !== p.entityId) {
    // Both companies in scope: the current one by loadProject, the new one here.
    entity = await loadActiveEntity(tx, ctx, input.entityId)
    // A PO belongs to the project's company (plan §2): the FK on purchase_orders backs it up.
    if (await hasPos(tx, ctx.organizationId, p.id)) throw projectHasPos()
    out.company = { column: { entityId: entity.id }, before: undefined, after: undefined }
  }
  if (input.plannedStartOn !== undefined || input.plannedHandoverOn !== undefined) {
    const { start, end } = datesAfter(p, input)
    if (start !== p.plannedStartOn || end !== p.plannedHandoverOn) {
      await assertPlanInside(tx, ctx, p.id, start, end)
    }
    set('plannedStartOn', { plannedStartOn: start }, p.plannedStartOn, start)
    set('plannedHandoverOn', { plannedHandoverOn: end }, p.plannedHandoverOn, end)
  }
  if (input.plannedUnits !== undefined) {
    const v = input.plannedUnits ?? null
    set('plannedUnits', { plannedUnits: v }, p.plannedUnits, v)
  }
  const managerId =
    input.managerMemberId !== undefined ? (input.managerMemberId ?? null) : p.managerMemberId
  if (managerId && (managerId !== p.managerMemberId || entity.id !== p.entityId)) {
    await assertManager(tx, ctx.organizationId, managerId, entity, p.id)
  }
  if (managerId !== p.managerMemberId) {
    out.manager = {
      column: { managerMemberId: managerId },
      before: await managerName(tx, ctx, p.managerMemberId),
      after: await managerName(tx, ctx, managerId),
    }
  }
  return out
}

/**
 * Sales slice 1 (question 4): an area that units use stays, archived units included, so a
 * restored unit finds its block ("Block A has 20 units. Move them to another block first.").
 * Checked under the project lock, which adding units also takes.
 */
async function assertRemovedAreasUnused(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
  removed: readonly { id: string; name: string }[],
): Promise<void> {
  const counts = await areaUnitCounts(
    tx,
    organizationId,
    projectId,
    removed.map((a) => a.id),
  )
  const used = removed.find((a) => (counts.get(a.id) ?? 0) > 0)
  if (!used) return
  const n = counts.get(used.id) ?? 0
  throw conflict(
    'area_has_units',
    `${used.name} has ${n === 1 ? '1 unit' : `${n} units`}. Move them to another block first.`,
  )
}

/**
 * Areas: one with an id is kept (renamed when it differs), one without is added, one left out is
 * archived. Returns the names before and after for the trail, or null when nothing changed.
 */
async function applyAreas(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  wanted: UpdateInput['areas'],
): Promise<{ before: string[]; after: string[] } | null> {
  if (!wanted) return null
  const current = await tx
    .select({ id: projectAreas.id, name: projectAreas.name, sortOrder: projectAreas.sortOrder })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, ctx.organizationId),
        eq(projectAreas.projectId, projectId),
        isNull(projectAreas.archivedAt),
      ),
    )
    .orderBy(asc(projectAreas.sortOrder), asc(projectAreas.id))
  const byId = new Map(current.map((a) => [a.id, a]))
  const keep = new Set(wanted.flatMap((a) => (a.id && byId.has(a.id) ? [a.id] : [])))
  await assertRemovedAreasUnused(
    tx,
    ctx.organizationId,
    projectId,
    current.filter((a) => !keep.has(a.id)),
  )
  const scope = (id: string) =>
    and(eq(projectAreas.organizationId, ctx.organizationId), eq(projectAreas.id, id))
  // Archive first, so a name freed by a removed area can be reused in the same save.
  for (const a of current) {
    if (!keep.has(a.id)) {
      await tx.update(projectAreas).set({ archivedAt: new Date() }).where(scope(a.id))
    }
  }
  let changed = current.some((a) => !keep.has(a.id))
  for (const [sortOrder, a] of wanted.entries()) {
    const existing = a.id ? byId.get(a.id) : undefined
    if (existing) {
      if (existing.name === a.name && existing.sortOrder === sortOrder) continue
      changed ||= existing.name !== a.name
      await tx.update(projectAreas).set({ name: a.name, sortOrder }).where(scope(existing.id))
    } else {
      changed = true
      await tx
        .insert(projectAreas)
        .values({ organizationId: ctx.organizationId, projectId, name: a.name, sortOrder })
    }
  }
  if (!changed) return null
  return { before: current.map((a) => a.name), after: wanted.map((a) => a.name) }
}

const auditSide = (changes: Record<string, Change>, side: 'before' | 'after') =>
  Object.fromEntries(
    Object.entries(changes)
      .filter(([k]) => k !== 'company')
      .map(([k, c]) => [k, c[side] ?? null]),
  )

/**
 * Edit project: only the fields sent. The version must be the one loaded (else CONFLICT
 * `stale` naming who saved). Moving to another company needs both in the editor's companies.
 */
export async function updateProject(
  ctx: ServiceContext,
  input: UpdateInput,
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.id, { lock: true })
    assertWritable(p)
    await assertFresh(tx, ctx, p, { version: input.expectedVersion }, 'project')
    const changes = await changesOf(tx, ctx, p, input)
    const areas = await applyAreas(tx, ctx, p.id, input.areas)
    const keys = Object.keys(changes)
    if (keys.length === 0 && !areas) return projectDetail(tx, ctx, p.id)
    const columns = Object.assign({}, ...keys.map((k) => changes[k]?.column))
    const moving = changes.company !== undefined
    const holdersBefore = moving ? await projectHolderCompanies(tx, ctx.organizationId, p.id) : []
    await tx
      .update(projects)
      .set({ ...columns, version: sql`${projects.version} + 1` })
      .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, p.id)))
      .catch((e: unknown) => {
        throw projectHasPosRace(nameRace(e))
      })
    const entityId = (columns.entityId as string | undefined) ?? p.entityId
    // Members limited to this project follow it to its new company (or lose a company their own
    // company limit doesn't cover): the trail notes who, as no member event is written for it.
    const membersMoved = moving
      ? companiesMoved(holdersBefore, await projectHolderCompanies(tx, ctx.organizationId, p.id))
      : []
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.project.updated',
      actor: actorOf(ctx),
      target: projectTarget({ id: p.id, name: (columns.name as string | undefined) ?? p.name }),
      before: { ...auditSide(changes, 'before'), ...(areas && { areas: areas.before }) },
      after: { ...auditSide(changes, 'after'), ...(areas && { areas: areas.after }) },
      metadata: {
        entityId,
        ...(entityId !== p.entityId && { fromEntityId: p.entityId }),
        ...(membersMoved.length && { membersCompaniesMoved: membersMoved }),
      },
    })
    return projectDetail(tx, ctx, p.id)
  })
}

/**
 * Slice 3: Start construction (from planning or approved) with a BoQ above ₦0 keeps the original
 * budget, in the same transaction as the move (question 7). Back to construction from completed
 * isn't a start, so it keeps nothing; and a kept original is never replaced.
 */
async function onStatusChanged(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: ProjectRecord,
  to: ProjectStatus,
): Promise<void> {
  const starting = project.status === 'planning' || project.status === 'approved'
  if (to === 'in_construction' && starting) await baselineOnConstruction(tx, ctx, project)
}

const index = (s: ProjectStatus) => PROJECT_STATUSES.indexOf(s)

/**
 * Move the status one step (or planning → construction), forward or back. Leaving planning needs
 * both dates; handed over → completed counts against the plan again.
 */
export async function setProjectStatus(
  ctx: ServiceContext,
  input: { id: string; expectedVersion: number; status: ProjectStatus },
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.id, { lock: true })
    assertWritable(p)
    await assertFresh(tx, ctx, p, { version: input.expectedVersion }, 'project')
    if (input.status === p.status) return projectDetail(tx, ctx, p.id)
    if (!canMoveStatus(p.status, input.status)) {
      throw conflict(
        'status_not_next',
        `A project moves one step at a time: it can't go from ${PROJECT_STATUS_LABELS[p.status]} to ${PROJECT_STATUS_LABELS[input.status]}.`,
      )
    }
    if (statusNeedsDates(input.status) && !p.plannedStartOn) {
      throw conflict(
        'status_needs_dates',
        'Add the planned start and handover dates before moving the project on.',
      )
    }
    if (p.status === 'handed_over') await assertWithinLimit(tx, ctx, 'projects', 1)
    if (!isOpenProject(p) && isOpenProject({ ...p, status: input.status })) {
      await assertLinkedParcelsLive(tx, ctx, p.id)
    }
    await tx
      .update(projects)
      .set({ status: input.status, version: sql`${projects.version} + 1` })
      .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, p.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.project.status_changed',
      actor: actorOf(ctx),
      target: projectTarget(p),
      before: { status: p.status },
      after: { status: input.status },
      metadata: {
        entityId: p.entityId,
        status: input.status,
        fromStatus: p.status,
        back: index(input.status) < index(p.status),
      },
    })
    await onStatusChanged(tx, ctx, p, input.status)
    return projectDetail(tx, ctx, p.id)
  })
}

/** Archive: leaves the list, stays reachable read-only by link. Twice answers it as it is (Undo). */
export async function archiveProject(ctx: ServiceContext, id: string): Promise<ProjectRow> {
  return setArchived(ctx, id, true)
}

/**
 * Restore (and Undo of archive): within the plan's limit unless handed over, and only while no
 * other project has taken its name.
 */
export async function restoreProject(ctx: ServiceContext, id: string): Promise<ProjectRow> {
  return setArchived(ctx, id, false)
}

async function setArchived(ctx: ServiceContext, id: string, archive: boolean): Promise<ProjectRow> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, id, { lock: true })
    if (p.entityArchived) throw entityArchivedConflict(p.entityName)
    const open = archive && !p.archivedAt ? await openPoOn(tx, ctx.organizationId, p.id) : null
    if (open) {
      throw conflict('po_open', `Close or cancel ${open} before archiving this project.`)
    }
    if (!archive && p.archivedAt) {
      await assertNameFree(tx, ctx, p.name, p.id)
      if (p.status !== 'handed_over') await assertWithinLimit(tx, ctx, 'projects', 1)
      if (isOpenProject({ ...p, archivedAt: null })) await assertLinkedParcelsLive(tx, ctx, p.id)
    }
    const [row] = await tx
      .update(projects)
      .set({
        ...(archive
          ? { archivedAt: new Date(), archivedByUserId: ctx.user.id }
          : { archivedAt: null, archivedByUserId: null }),
        // An edit sheet opened before the archive must not save over it.
        version: sql`${projects.version} + 1`,
      })
      .where(
        and(
          eq(projects.organizationId, ctx.organizationId),
          eq(projects.id, id),
          archive ? isNull(projects.archivedAt) : isNotNull(projects.archivedAt),
        ),
      )
      .returning({ id: projects.id })
      .catch((e: unknown) => {
        throw nameRace(e)
      })
    if (row) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: archive ? 'projects.project.archived' : 'projects.project.restored',
        actor: actorOf(ctx),
        target: projectTarget(p),
        metadata: { entityId: p.entityId },
      })
      // An archived project's price link dies with it, for good (restoring doesn't revive it).
      if (archive)
        await turnOffLinksFor(tx, ctx.organizationId, { projectIds: [p.id] }, 'project_archived')
    }
    return projectRow(tx, ctx, id)
  })
}

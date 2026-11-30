import {
  type createMilestoneInput,
  MAX_PROJECT_MILESTONES,
  PHASE_LABELS,
  type ProgressSave,
  type ProjectDetail,
  type ProjectPhase,
  type updateMilestoneInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { milestoneEvidence, projectMilestones, projectPhases, projects } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import { phaseOfProject } from './phases.service'
import { updateProgress } from './progress.service'
import {
  assertFresh,
  assertWritable,
  loadProject,
  type ProjectRecord,
  projectScope,
  projectTarget,
} from './project-access'
import { projectDetail } from './project-read'
import { refreshPlan } from './project-writes'

// Milestones (plan §2): add, edit, remove (planning only, not done), mark done (through Update
// progress, so it has Undo) and reopen with *What happened*. The planned date is the baseline:
// it changes only in planning; the forecast moves any time and may pass the planned handover.

const dayText = (iso: string) => formatDate(new Date(`${iso}T12:00:00Z`))

const BASELINE_LOCKED = 'Move the forecast date instead.'

type MilestoneRecord = {
  id: string
  projectId: string
  phaseId: string
  phase: ProjectPhase
  name: string
  plannedOn: string
  forecastOn: string
  doneOn: string | null
}

/** The milestone's project, through projectScope: outside it (or missing) is NOT_FOUND. */
async function projectOfMilestone(db: DbOrTx, ctx: ServiceContext, id: string): Promise<string> {
  const [row] = await db
    .select({ projectId: projectMilestones.projectId })
    .from(projectMilestones)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, projectMilestones.organizationId),
        eq(projects.id, projectMilestones.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(projectMilestones.id, id)))
  if (!row) throw notFound()
  return row.projectId
}

/** The project locked, then its milestone (lock order: project first). */
async function lockMilestone(tx: DbOrTx, ctx: ServiceContext, id: string) {
  const project = await loadProject(tx, ctx, await projectOfMilestone(tx, ctx, id), { lock: true })
  const [m] = await tx
    .select({
      id: projectMilestones.id,
      projectId: projectMilestones.projectId,
      phaseId: projectMilestones.phaseId,
      phase: projectPhases.phase,
      name: projectMilestones.name,
      plannedOn: projectMilestones.plannedOn,
      forecastOn: projectMilestones.forecastOn,
      doneOn: projectMilestones.doneOn,
    })
    .from(projectMilestones)
    .innerJoin(
      projectPhases,
      and(
        eq(projectPhases.organizationId, projectMilestones.organizationId),
        eq(projectPhases.id, projectMilestones.phaseId),
      ),
    )
    .where(
      and(eq(projectMilestones.organizationId, ctx.organizationId), eq(projectMilestones.id, id)),
    )
  if (!m) throw notFound()
  return { project, milestone: m as MilestoneRecord }
}

/** A planned date inside the project's dates (forecasts may slip past them). */
function assertInsideProject(p: ProjectRecord, date: string): void {
  if (!p.plannedStartOn || !p.plannedHandoverOn) {
    throw badRequest('date_outside_project', "Set the project's planned dates first.")
  }
  if (date < p.plannedStartOn || date > p.plannedHandoverOn) {
    throw badRequest(
      'date_outside_project',
      `Plan it between ${dayText(p.plannedStartOn)} and ${dayText(p.plannedHandoverOn)}.`,
    )
  }
}

async function phaseOf(tx: DbOrTx, ctx: ServiceContext, projectId: string, phaseId: string) {
  const [row] = await tx
    .select({ id: projectPhases.id, phase: projectPhases.phase })
    .from(projectPhases)
    .where(phaseOfProject(ctx.organizationId, projectId, phaseId))
  if (!row) throw notFound()
  return row
}

const metadataOf = (p: ProjectRecord, m: { id: string; name: string; phase: ProjectPhase }) => ({
  entityId: p.entityId,
  milestoneId: m.id,
  milestoneName: m.name,
  phase: m.phase,
})

async function audit(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  action:
    | 'projects.milestone.created'
    | 'projects.milestone.updated'
    | 'projects.milestone.removed'
    | 'projects.milestone.undone',
  m: { id: string; name: string; phase: ProjectPhase },
  change: { before?: Record<string, unknown>; after?: Record<string, unknown> },
  extra: Record<string, unknown> = {},
) {
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action,
    actor: actorOf(ctx),
    target: projectTarget(p),
    ...change,
    metadata: { ...metadataOf(p, m), ...extra },
  })
}

export async function createMilestone(
  ctx: ServiceContext,
  input: z.output<typeof createMilestoneInput>,
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    await assertFresh(tx, ctx, p, { planVersion: input.expectedPlanVersion }, 'plan')
    const phase = await phaseOf(tx, ctx, p.id, input.phaseId)
    assertInsideProject(p, input.plannedOn)
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(projectMilestones)
      .where(
        and(
          eq(projectMilestones.organizationId, ctx.organizationId),
          eq(projectMilestones.projectId, p.id),
        ),
      )
    if (n >= MAX_PROJECT_MILESTONES) {
      throw badRequest(
        'too_many_milestones',
        `A project can have up to ${MAX_PROJECT_MILESTONES} milestones.`,
      )
    }
    const forecastOn = input.forecastOn ?? input.plannedOn
    const [row] = await tx
      .insert(projectMilestones)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.id,
        phaseId: phase.id,
        name: input.name,
        plannedOn: input.plannedOn,
        forecastOn,
        createdByUserId: ctx.user.id,
      })
      .returning({ id: projectMilestones.id })
    if (!row) throw new Error('Milestone insert failed')
    await refreshPlan(tx, ctx, p)
    await audit(
      tx,
      ctx,
      p,
      'projects.milestone.created',
      { id: row.id, name: input.name, phase: phase.phase },
      {
        after: {
          name: input.name,
          phase: PHASE_LABELS[phase.phase],
          plannedOn: input.plannedOn,
          forecastOn,
        },
      },
    )
    return projectDetail(tx, ctx, p.id)
  })
}

export async function updateMilestone(
  ctx: ServiceContext,
  input: z.output<typeof updateMilestoneInput>,
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const { project: p, milestone: m } = await lockMilestone(tx, ctx, input.id)
    assertWritable(p)
    await assertFresh(tx, ctx, p, { planVersion: input.expectedPlanVersion }, 'plan')
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    const columns: Partial<typeof projectMilestones.$inferInsert> = {}
    let phase = { id: m.phaseId, phase: m.phase }
    if (input.name !== undefined && input.name !== m.name) {
      Object.assign(before, { name: m.name })
      Object.assign(after, { name: input.name })
      columns.name = input.name
    }
    if (input.phaseId !== undefined && input.phaseId !== m.phaseId) {
      phase = await phaseOf(tx, ctx, p.id, input.phaseId)
      Object.assign(before, { phase: PHASE_LABELS[m.phase] })
      Object.assign(after, { phase: PHASE_LABELS[phase.phase] })
      columns.phaseId = phase.id
    }
    if (input.plannedOn !== undefined && input.plannedOn !== m.plannedOn) {
      if (p.status !== 'planning') throw conflict('baseline_locked', BASELINE_LOCKED)
      assertInsideProject(p, input.plannedOn)
      Object.assign(before, { plannedOn: m.plannedOn })
      Object.assign(after, { plannedOn: input.plannedOn })
      columns.plannedOn = input.plannedOn
    }
    if (input.forecastOn !== undefined && input.forecastOn !== m.forecastOn) {
      Object.assign(before, { forecastOn: m.forecastOn })
      Object.assign(after, { forecastOn: input.forecastOn })
      columns.forecastOn = input.forecastOn
    }
    if (Object.keys(columns).length === 0) return projectDetail(tx, ctx, p.id)
    await tx
      .update(projectMilestones)
      .set(columns)
      .where(
        and(
          eq(projectMilestones.organizationId, ctx.organizationId),
          eq(projectMilestones.id, m.id),
        ),
      )
    await refreshPlan(tx, ctx, p)
    const named = { id: m.id, name: columns.name ?? m.name, phase: phase.phase }
    await audit(tx, ctx, p, 'projects.milestone.updated', named, { before, after })
    return projectDetail(tx, ctx, p.id)
  })
}

/** Only while the project is in planning and the milestone isn't done nor has evidence (question 5). */
export async function removeMilestone(
  ctx: ServiceContext,
  input: { id: string; expectedPlanVersion: number },
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const { project: p, milestone: m } = await lockMilestone(tx, ctx, input.id)
    assertWritable(p)
    await assertFresh(tx, ctx, p, { planVersion: input.expectedPlanVersion }, 'plan')
    if (m.doneOn) {
      throw conflict('milestone_done', `${m.name} is done, so it stays in the plan's history.`)
    }
    // Evidence is append-only and points here (a reopened milestone keeps it).
    if (await hasEvidence(tx, ctx, m.id)) {
      throw conflict(
        'milestone_has_evidence',
        "This milestone has evidence, so it stays in the plan's history.",
      )
    }
    if (p.status !== 'planning') {
      throw conflict(
        'baseline_locked',
        'Milestones can be removed only while the project is in planning. Move the forecast date instead.',
      )
    }
    await tx
      .delete(projectMilestones)
      .where(
        and(
          eq(projectMilestones.organizationId, ctx.organizationId),
          eq(projectMilestones.id, m.id),
        ),
      )
    await refreshPlan(tx, ctx, p)
    await audit(tx, ctx, p, 'projects.milestone.removed', m, {
      before: { name: m.name, phase: PHASE_LABELS[m.phase], plannedOn: m.plannedOn },
    })
    return projectDetail(tx, ctx, p.id)
  })
}

async function hasEvidence(tx: DbOrTx, ctx: ServiceContext, milestoneId: string) {
  const [row] = await tx
    .select({ id: milestoneEvidence.id })
    .from(milestoneEvidence)
    .where(
      and(
        eq(milestoneEvidence.organizationId, ctx.organizationId),
        eq(milestoneEvidence.milestoneId, milestoneId),
      ),
    )
    .limit(1)
  return row !== undefined
}

/** Mark done with evidence: one save of Update progress, so the toast's Undo works the same. */
export async function markMilestoneDone(
  ctx: ServiceContext,
  input: { id: string; expectedPlanVersion: number; doneOn: string; evidenceFileIds: string[] },
): Promise<ProgressSave> {
  const projectId = await projectOfMilestone(ctx.db, ctx, input.id)
  return updateProgress(ctx, {
    projectId,
    expectedPlanVersion: input.expectedPlanVersion,
    phases: [],
    milestones: [{ id: input.id, doneOn: input.doneOn, evidenceFileIds: input.evidenceFileIds }],
  })
}

/** Reopen a milestone done earlier (past Undo): needs *What happened*; evidence stays. */
export async function reopenMilestone(
  ctx: ServiceContext,
  input: { id: string; expectedPlanVersion: number; reason: string },
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const { project: p, milestone: m } = await lockMilestone(tx, ctx, input.id)
    assertWritable(p)
    await assertFresh(tx, ctx, p, { planVersion: input.expectedPlanVersion }, 'plan')
    if (!m.doneOn) throw conflict('not_done', `${m.name} isn't marked done.`)
    await tx
      .update(projectMilestones)
      .set({ doneOn: null, doneByUserId: null, doneRecordedAt: null })
      .where(
        and(
          eq(projectMilestones.organizationId, ctx.organizationId),
          eq(projectMilestones.id, m.id),
        ),
      )
    await refreshPlan(tx, ctx, p)
    await audit(
      tx,
      ctx,
      p,
      'projects.milestone.undone',
      m,
      { before: { doneOn: m.doneOn }, after: { doneOn: null } },
      { reason: input.reason },
    )
    return projectDetail(tx, ctx, p.id)
  })
}

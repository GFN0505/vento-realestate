import { randomUUID } from 'node:crypto'
import {
  lagosTodayIso,
  PERCENT_STEP,
  PHASE_LABELS,
  PROGRESS_UNDO_SECONDS,
  type ProgressSave,
  type ProjectDetail,
  type updateProgressInput,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { auditEvents, milestoneEvidence, projectMilestones, projectPhases } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { attachFile, keepUpload } from '@/modules/files/files.records'
import {
  assertFresh,
  assertWritable,
  loadProject,
  type ProjectRecord,
  projectTarget,
} from './project-access'
import { projectDetail } from './project-read'
import { refreshPlan } from './project-writes'

// Update progress (plan §2, §4): phase % and milestones done in one transaction, one audit event
// per change under one saveId; Undo puts back exactly that save's events (the undoStage pattern
// widened to a group), for its author, within 2 minutes, before any other plan change.

type Input = z.output<typeof updateProgressInput>

export type PhaseState = {
  percentComplete: number
  actualStartOn: string | null
  actualEndOn: string | null
}

const FUTURE = 'Enter a date on or before today.'

/**
 * A phase after a save: the first move above 0 starts it today, 100 ends it today, leaving 100
 * clears the end, and back to 0 keeps the start (work did start). Typed dates win.
 */
export function nextPhaseState(
  old: PhaseState,
  input: { percent: number; actualStartOn?: string | null; actualEndOn?: string | null },
  today: string,
): PhaseState {
  const percent = input.percent
  if (percent % PERCENT_STEP !== 0 || percent < 0 || percent > 100) {
    throw badRequest('percent_step', 'Use steps of 5%.')
  }
  if (input.actualEndOn && percent < 100) {
    throw badRequest('actual_dates', 'A phase ends only at 100%.')
  }
  const typedStart = input.actualStartOn !== undefined ? input.actualStartOn : old.actualStartOn
  const start = typedStart ?? (percent > 0 ? today : null)
  const end = percent === 100 ? (input.actualEndOn ?? old.actualEndOn ?? today) : null
  if ((start && start > today) || (end && end > today)) throw badRequest('future_date', FUTURE)
  if (start && end && start > end) {
    throw badRequest('actual_dates', 'Enter an end date on or after the start.')
  }
  return { percentComplete: percent, actualStartOn: start, actualEndOn: end }
}

const same = (a: PhaseState, b: PhaseState) =>
  a.percentComplete === b.percentComplete &&
  a.actualStartOn === b.actualStartOn &&
  a.actualEndOn === b.actualEndOn

const asAudit = (s: PhaseState) => ({
  percent: s.percentComplete,
  actualStartOn: s.actualStartOn,
  actualEndOn: s.actualEndOn,
})

type Save = { saveId: string; planVersion: number; today: string }

async function savePhases(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  items: Input['phases'],
  save: Save,
): Promise<number> {
  if (items.length === 0) return 0
  const rows = await tx
    .select({
      id: projectPhases.id,
      phase: projectPhases.phase,
      percentComplete: projectPhases.percentComplete,
      actualStartOn: projectPhases.actualStartOn,
      actualEndOn: projectPhases.actualEndOn,
    })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, p.id),
        inArray(
          projectPhases.id,
          items.map((i) => i.phaseId),
        ),
      ),
    )
  const byId = new Map(rows.map((r) => [r.id, r]))
  let changed = 0
  for (const item of items) {
    const row = byId.get(item.phaseId)
    if (!row) throw notFound()
    const next = nextPhaseState(row, item, save.today)
    if (same(row, next)) continue
    changed += 1
    await tx
      .update(projectPhases)
      .set({ ...next, updatedByUserId: ctx.user.id })
      .where(
        and(eq(projectPhases.organizationId, ctx.organizationId), eq(projectPhases.id, row.id)),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.progress.updated',
      actor: actorOf(ctx),
      target: projectTarget(p),
      before: asAudit(row),
      after: asAudit(next),
      metadata: {
        entityId: p.entityId,
        phaseId: row.id,
        phase: row.phase,
        phaseLabel: PHASE_LABELS[row.phase],
        saveId: save.saveId,
        planVersion: save.planVersion,
      },
    })
  }
  return changed
}

async function saveMilestones(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  items: Input['milestones'],
  save: Save,
): Promise<number> {
  if (items.length === 0) return 0
  const rows = await tx
    .select({
      id: projectMilestones.id,
      name: projectMilestones.name,
      doneOn: projectMilestones.doneOn,
      phase: projectPhases.phase,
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
      and(
        eq(projectMilestones.organizationId, ctx.organizationId),
        eq(projectMilestones.projectId, p.id),
        inArray(
          projectMilestones.id,
          items.map((i) => i.id),
        ),
      ),
    )
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const item of items) {
    const row = byId.get(item.id)
    if (!row) throw notFound()
    if (row.doneOn) throw conflict('milestone_done', `${row.name} is already marked done.`)
    if (item.doneOn > save.today) throw badRequest('future_date', FUTURE)
    await tx
      .update(projectMilestones)
      .set({ doneOn: item.doneOn, doneByUserId: ctx.user.id, doneRecordedAt: new Date() })
      .where(
        and(
          eq(projectMilestones.organizationId, ctx.organizationId),
          eq(projectMilestones.id, row.id),
        ),
      )
    for (const fileId of item.evidenceFileIds) {
      await attachFile(tx, ctx, fileId, 'milestone_evidence', { kept: true })
      await tx.insert(milestoneEvidence).values({
        organizationId: ctx.organizationId,
        milestoneId: row.id,
        fileId,
        addedByUserId: ctx.user.id,
      })
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.milestone.done',
      actor: actorOf(ctx),
      target: projectTarget(p),
      before: { doneOn: null },
      after: { doneOn: item.doneOn },
      metadata: {
        entityId: p.entityId,
        milestoneId: row.id,
        milestoneName: row.name,
        phase: row.phase,
        evidenceCount: item.evidenceFileIds.length,
        saveId: save.saveId,
        planVersion: save.planVersion,
      },
    })
  }
  return items.length
}

/**
 * Save progress. The plan version must be the one loaded (else CONFLICT `stale` naming who
 * saved, with nothing changed). Evidence is copied to kept/ before the transaction opens, so no
 * lock is held across a bucket round trip.
 */
export async function updateProgress(
  ctx: ServiceContext,
  input: Input,
  now: Date = new Date(),
): Promise<ProgressSave> {
  if (input.milestones.some((m) => m.evidenceFileIds.length > 0)) {
    // Scope first: a project outside the caller's reach is NOT_FOUND before any file is copied.
    await loadProject(ctx.db, ctx, input.projectId)
    for (const m of input.milestones) {
      for (const fileId of m.evidenceFileIds) await keepUpload(ctx, fileId, 'milestone_evidence')
    }
  }
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    await assertFresh(tx, ctx, p, { planVersion: input.expectedPlanVersion }, 'progress')
    const save = { saveId: randomUUID(), planVersion: p.planVersion + 1, today: lagosTodayIso(now) }
    const changed =
      (await savePhases(tx, ctx, p, input.phases, save)) +
      (await saveMilestones(tx, ctx, p, input.milestones, save))
    if (changed === 0) return { project: await projectDetail(tx, ctx, p.id), undo: null }
    await refreshPlan(tx, ctx, p)
    const until = new Date(now.getTime() + PROGRESS_UNDO_SECONDS * 1000).toISOString()
    return { project: await projectDetail(tx, ctx, p.id), undo: { saveId: save.saveId, until } }
  })
}

const UNDO_EXPIRED = 'This change can no longer be undone. Update progress again instead.'

type Json = Record<string, unknown>
const asJson = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})

/**
 * Undo in the toast: restores the before values of exactly the save's events, when the caller
 * made it, under 2 minutes ago, and nothing has changed the plan since. Evidence stays attached
 * (it's append-only). Otherwise CONFLICT `undo_expired`.
 */
export async function undoProgress(
  ctx: ServiceContext,
  input: { projectId: string; saveId: string },
  now: Date = new Date(),
): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    const events = await tx
      .select({
        action: auditEvents.action,
        actorUserId: auditEvents.actorUserId,
        createdAt: auditEvents.createdAt,
        before: auditEvents.before,
        metadata: auditEvents.metadata,
      })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, ctx.organizationId),
          eq(auditEvents.targetType, 'project'),
          eq(auditEvents.targetId, p.id),
          inArray(auditEvents.action, ['projects.progress.updated', 'projects.milestone.done']),
          sql`${auditEvents.metadata}->>'saveId' = ${input.saveId}`,
        ),
      )
    const cutoff = now.getTime() - PROGRESS_UNDO_SECONDS * 1000
    const undoable =
      events.length > 0 &&
      events.every(
        (e) =>
          e.actorUserId === ctx.user.id &&
          e.createdAt.getTime() > cutoff &&
          asJson(e.metadata).planVersion === p.planVersion,
      )
    if (!undoable) throw conflict('undo_expired', UNDO_EXPIRED)
    for (const e of events) {
      const meta = asJson(e.metadata)
      if (e.action === 'projects.progress.updated')
        await restorePhase(tx, ctx, p, meta, asJson(e.before))
      else await restoreMilestone(tx, ctx, p, meta)
    }
    await refreshPlan(tx, ctx, p)
    return projectDetail(tx, ctx, p.id)
  })
}

async function restorePhase(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  meta: Json,
  before: Json,
) {
  const phaseId = String(meta.phaseId)
  const [row] = await tx
    .select({
      percentComplete: projectPhases.percentComplete,
      actualStartOn: projectPhases.actualStartOn,
      actualEndOn: projectPhases.actualEndOn,
    })
    .from(projectPhases)
    .where(and(eq(projectPhases.organizationId, ctx.organizationId), eq(projectPhases.id, phaseId)))
  if (!row) throw conflict('undo_expired', UNDO_EXPIRED)
  const restored: PhaseState = {
    percentComplete: Number(before.percent),
    actualStartOn: (before.actualStartOn as string | null) ?? null,
    actualEndOn: (before.actualEndOn as string | null) ?? null,
  }
  await tx
    .update(projectPhases)
    .set({ ...restored, updatedByUserId: ctx.user.id })
    .where(and(eq(projectPhases.organizationId, ctx.organizationId), eq(projectPhases.id, phaseId)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.progress.updated',
    actor: actorOf(ctx),
    target: projectTarget(p),
    before: asAudit(row),
    after: asAudit(restored),
    // No saveId: an undo is never undone again.
    metadata: { ...meta, saveId: undefined, undoneSaveId: meta.saveId, undo: true },
  })
}

async function restoreMilestone(tx: DbOrTx, ctx: ServiceContext, p: ProjectRecord, meta: Json) {
  const milestoneId = String(meta.milestoneId)
  // The project is locked, so the date read here is the one the update clears.
  const [current] = await tx
    .select({ doneOn: projectMilestones.doneOn })
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.organizationId, ctx.organizationId),
        eq(projectMilestones.id, milestoneId),
      ),
    )
  if (!current) throw conflict('undo_expired', UNDO_EXPIRED)
  const [row] = await tx
    .update(projectMilestones)
    .set({ doneOn: null, doneByUserId: null, doneRecordedAt: null })
    .where(
      and(
        eq(projectMilestones.organizationId, ctx.organizationId),
        eq(projectMilestones.id, milestoneId),
      ),
    )
    .returning({ id: projectMilestones.id })
  if (!row) throw conflict('undo_expired', UNDO_EXPIRED)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.milestone.undone',
    actor: actorOf(ctx),
    target: projectTarget(p),
    before: { doneOn: current.doneOn },
    after: { doneOn: null },
    metadata: { ...meta, saveId: undefined, undoneSaveId: meta.saveId, undo: true },
  })
}

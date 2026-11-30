import {
  inPhaseOrder,
  PHASE_LABELS,
  type ProjectDetail,
  phaseDatesProblem,
  type setPhasesInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { qualified } from '@/db/qualified'
import { projectPhases } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { assertFresh, assertWritable, loadProject, projectTarget } from './project-access'
import { projectDetail } from './project-read'
import { refreshPlan } from './project-writes'

// Edit phases (plan §2): the full list wanted. A phase leaves only at 0% with no milestones (the
// 0028 trigger and the milestones' foreign key back it up); one added back is a new row. Planned
// dates are the baseline: they change only while the project is in planning.

type Input = z.output<typeof setPhasesInput>
/** A phase's planned dates as the audit trail keeps them, by phase label. */
type PhaseDates = { start: string | null; end: string | null }

const BASELINE =
  'Planned dates are the baseline. They can change only while the project is in planning.'

export async function setPhases(ctx: ServiceContext, input: Input): Promise<ProjectDetail> {
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    await assertFresh(tx, ctx, p, { planVersion: input.expectedPlanVersion }, 'plan')
    const current = await tx
      .select({
        id: projectPhases.id,
        phase: projectPhases.phase,
        plannedStartOn: projectPhases.plannedStartOn,
        plannedEndOn: projectPhases.plannedEndOn,
        percentComplete: projectPhases.percentComplete,
        milestones: sql<number>`(select count(*)::int from project_milestones m
          where m.organization_id = ${qualified(projectPhases.organizationId)}
            and m.phase_id = ${qualified(projectPhases.id)})`,
      })
      .from(projectPhases)
      .where(
        and(
          eq(projectPhases.organizationId, ctx.organizationId),
          eq(projectPhases.projectId, p.id),
        ),
      )
    const wanted = new Map(input.phases.map((ph) => [ph.phase, ph]))
    const removed = inPhaseOrder(current).filter((c) => !wanted.has(c.phase))
    for (const r of removed) {
      const label = PHASE_LABELS[r.phase]
      if (r.percentComplete > 0) {
        throw conflict(
          'phase_in_use',
          `${label} is ${r.percentComplete}% done. Set it back to 0% before removing it.`,
        )
      }
      if (r.milestones > 0) {
        throw conflict('phase_in_use', `${label} has milestones. Move them first.`)
      }
    }
    const byPhase = new Map(current.map((c) => [c.phase, c]))
    const added: string[] = []
    const moved: string[] = []
    const datesBefore: Record<string, PhaseDates> = {}
    const datesAfter: Record<string, PhaseDates> = {}
    for (const w of inPhaseOrder(input.phases)) {
      const start = w.plannedStartOn ?? null
      const end = w.plannedEndOn ?? null
      const problem = phaseDatesProblem(w, p)
      if (problem) throw badRequest('date_outside_project', `${PHASE_LABELS[w.phase]}: ${problem}.`)
      const existing = byPhase.get(w.phase)
      if (!existing) {
        added.push(PHASE_LABELS[w.phase])
        await tx.insert(projectPhases).values({
          organizationId: ctx.organizationId,
          projectId: p.id,
          phase: w.phase,
          plannedStartOn: start,
          plannedEndOn: end,
        })
        continue
      }
      if (existing.plannedStartOn === start && existing.plannedEndOn === end) continue
      if (p.status !== 'planning') throw conflict('baseline_locked', BASELINE)
      moved.push(PHASE_LABELS[w.phase])
      datesBefore[PHASE_LABELS[w.phase]] = {
        start: existing.plannedStartOn,
        end: existing.plannedEndOn,
      }
      datesAfter[PHASE_LABELS[w.phase]] = { start, end }
      await tx
        .update(projectPhases)
        .set({ plannedStartOn: start, plannedEndOn: end, updatedByUserId: ctx.user.id })
        .where(
          and(
            eq(projectPhases.organizationId, ctx.organizationId),
            eq(projectPhases.id, existing.id),
          ),
        )
    }
    for (const r of removed) {
      await tx
        .delete(projectPhases)
        .where(
          and(eq(projectPhases.organizationId, ctx.organizationId), eq(projectPhases.id, r.id)),
        )
    }
    if (removed.length === 0 && added.length === 0 && moved.length === 0) {
      return projectDetail(tx, ctx, p.id)
    }
    const planVersion = await refreshPlan(tx, ctx, p)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.phases.changed',
      actor: actorOf(ctx),
      target: projectTarget(p),
      before: {
        phases: inPhaseOrder(current).map((c) => PHASE_LABELS[c.phase]),
        ...(moved.length > 0 && { dates: datesBefore }),
      },
      after: {
        phases: inPhaseOrder(input.phases).map((w) => PHASE_LABELS[w.phase]),
        ...(moved.length > 0 && { dates: datesAfter }),
      },
      metadata: {
        entityId: p.entityId,
        added,
        removed: removed.map((r) => PHASE_LABELS[r.phase]),
        datesChanged: moved,
        planVersion,
      },
    })
    return projectDetail(tx, ctx, p.id)
  })
}

/** A phase of this project (milestones check theirs with it). */
export const phaseOfProject = (organizationId: string, projectId: string, phaseId: string) =>
  and(
    eq(projectPhases.organizationId, organizationId),
    eq(projectPhases.projectId, projectId),
    eq(projectPhases.id, phaseId),
  )

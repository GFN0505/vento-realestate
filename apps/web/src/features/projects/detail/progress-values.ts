import {
  PERCENT_STEP,
  PHASE_LABELS,
  type ProjectDetail,
  type ProjectPhaseRow,
  type UpdateProgressInput,
} from '@vento/shared'

/*
 * What Update progress holds while it's open: each phase's % and actual dates, and which
 * milestones are being marked done (with their date). Only what changed is sent.
 */

export type PhaseDraft = { percent: number; actualStartOn: string; actualEndOn: string }
export type MilestoneDraft = { done: boolean; doneOn: string }
export type ProgressDraft = {
  phases: Record<string, PhaseDraft>
  milestones: Record<string, MilestoneDraft>
}

export function initialDraft(project: ProjectDetail, today: string): ProgressDraft {
  return {
    phases: Object.fromEntries(
      project.phases.map((p) => [
        p.id,
        {
          percent: p.percentComplete,
          actualStartOn: p.actualStartOn ?? '',
          actualEndOn: p.actualEndOn ?? '',
        },
      ]),
    ),
    milestones: Object.fromEntries(
      project.milestones
        .filter((m) => !m.doneOn)
        .map((m) => [m.id, { done: false, doneOn: today }]),
    ),
  }
}

/** A flat record rebuilt on `next`, keeping only the fields the person changed from `base`. */
export function rebaseFields<T extends object>(base: T, draft: T, next: T): T {
  const out = { ...next }
  for (const key of Object.keys(draft) as (keyof T)[]) {
    if (draft[key] !== base[key]) out[key] = draft[key]
  }
  return out
}

/**
 * **Check the latest**: the draft rebuilt from the latest project, with only what this person
 * touched put back. Someone else's save shows in the steppers and is never sent back.
 */
export function rebaseDraft(
  base: ProjectDetail,
  draft: ProgressDraft,
  latest: ProjectDetail,
  today: string,
): ProgressDraft {
  const before = initialDraft(base, today)
  const after = initialDraft(latest, today)
  const merge = <T extends object>(
    from: Record<string, T>,
    mine: Record<string, T>,
    to: Record<string, T>,
  ): Record<string, T> =>
    Object.fromEntries(
      Object.entries(to).map(([id, next]) => {
        const was = from[id]
        const now = mine[id]
        return [id, was && now ? rebaseFields(was, now, next) : next]
      }),
    )
  return {
    phases: merge(before.phases, draft.phases, after.phases),
    milestones: merge(before.milestones, draft.milestones, after.milestones),
  }
}

/** The milestones ticked done with a date after today (the server refuses those). */
export function futureDoneDates(draft: ProgressDraft, today: string): string[] {
  return Object.entries(draft.milestones)
    .filter(([, m]) => m.done && m.doneOn > today)
    .map(([id]) => id)
}

/** −/+ in 5% steps, never below 0 or over 100. */
export function stepPercent(percent: number, direction: 1 | -1): number {
  return Math.min(100, Math.max(0, percent + direction * PERCENT_STEP))
}

/** "Superstructure · 75% · planned 70% by today". */
export function phaseLine(phase: ProjectPhaseRow, percent: number): string {
  const planned = phase.plannedStartOn
    ? ` · planned ${Math.round(Number(phase.plannedPercentToday))}% by today`
    : ''
  return `${PHASE_LABELS[phase.phase]} · ${percent}%${planned}`
}

const changed = (p: ProjectPhaseRow, d: PhaseDraft) =>
  d.percent !== p.percentComplete ||
  d.actualStartOn !== (p.actualStartOn ?? '') ||
  d.actualEndOn !== (p.actualEndOn ?? '')

export function isDirty(project: ProjectDetail, draft: ProgressDraft): boolean {
  return (
    project.phases.some((p) => {
      const d = draft.phases[p.id]
      return d !== undefined && changed(p, d)
    }) || Object.values(draft.milestones).some((m) => m.done)
  )
}

/**
 * The request: changed phases (actual dates only when edited by hand; otherwise the server
 * follows the %), and the milestones ticked done with their evidence.
 */
export function progressInput(
  project: ProjectDetail,
  draft: ProgressDraft,
  evidence: Record<string, string[]>,
): UpdateProgressInput {
  const phases = project.phases.flatMap((p) => {
    const d = draft.phases[p.id]
    if (!d || !changed(p, d)) return []
    return [
      {
        phaseId: p.id,
        percent: d.percent,
        ...(d.actualStartOn !== (p.actualStartOn ?? '') && {
          actualStartOn: d.actualStartOn || null,
        }),
        ...(d.actualEndOn !== (p.actualEndOn ?? '') &&
          d.percent === 100 && {
            actualEndOn: d.actualEndOn || null,
          }),
      },
    ]
  })
  const milestones = Object.entries(draft.milestones)
    .filter(([, m]) => m.done)
    .map(([id, m]) => ({ id, doneOn: m.doneOn, evidenceFileIds: evidence[id] ?? [] }))
  return { projectId: project.id, expectedPlanVersion: project.planVersion, phases, milestones }
}

/** The toast: "Progress saved · Superstructure 75%" (the first phase changed), or just saved. */
export function savedToastText(project: ProjectDetail, draft: ProgressDraft): string {
  const first = project.phases.find((p) => {
    const d = draft.phases[p.id]
    return d && d.percent !== p.percentComplete
  })
  const d = first && draft.phases[first.id]
  return first && d
    ? `Progress saved · ${PHASE_LABELS[first.phase]} ${d.percent}%`
    : 'Progress saved'
}

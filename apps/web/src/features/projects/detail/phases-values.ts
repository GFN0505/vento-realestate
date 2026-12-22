import { PHASE_LABELS, PROJECT_PHASES, type ProjectDetail, type ProjectPhase } from '@vento/shared'
import { rebaseFields } from './progress-values'

/* Edit phases: one row per catalog phase, present or not, with its planned dates. */

export type PhaseRow = {
  phase: ProjectPhase
  included: boolean
  start: string
  end: string
  locked: string | null
}

/** Why a present phase can't be removed: it has work done or milestones (the server agrees). */
export function removeBlocked(project: ProjectDetail, phase: ProjectPhase): string | null {
  const row = project.phases.find((p) => p.phase === phase)
  if (!row) return null
  if (row.percentComplete > 0)
    return `${PHASE_LABELS[phase]} is ${row.percentComplete}% done. Set it back to 0% before removing it.`
  if (project.milestones.some((m) => m.phaseId === row.id))
    return `${PHASE_LABELS[phase]} has milestones. Move them first.`
  return null
}

export function phaseRows(project: ProjectDetail): PhaseRow[] {
  return PROJECT_PHASES.map((phase) => {
    const row = project.phases.find((p) => p.phase === phase)
    return {
      phase,
      included: Boolean(row),
      start: row?.plannedStartOn ?? '',
      end: row?.plannedEndOn ?? '',
      locked: removeBlocked(project, phase),
    }
  })
}

/**
 * Check the latest: every row as the latest project has it, with only the person's own changes
 * (in or out, dates) put back. Whether a phase can be removed always follows the latest.
 */
export function rebaseRows(base: PhaseRow[], rows: PhaseRow[], latest: PhaseRow[]): PhaseRow[] {
  return latest.map((next, i) => {
    const was = base[i]
    const mine = rows[i]
    if (!was || !mine) return next
    return { ...rebaseFields(was, mine, next), locked: next.locked }
  })
}

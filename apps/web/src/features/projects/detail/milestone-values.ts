import {
  createMilestoneInput,
  type MilestoneRow,
  type ProjectDetail,
  updateMilestoneInput,
} from '@vento/shared'

/*
 * Add / edit a milestone: the fields as typed, checked with the shared schema before sending.
 * Planned dates are the baseline: editable only while the project is in planning.
 */

export type MilestoneFields = {
  name: string
  phaseId: string
  plannedOn: string
  forecastOn: string
}
export type FieldProblems = Partial<Record<keyof MilestoneFields, string>>

export function milestoneFields(project: ProjectDetail, m: MilestoneRow | null): MilestoneFields {
  return m
    ? { name: m.name, phaseId: m.phaseId, plannedOn: m.plannedOn, forecastOn: m.forecastOn }
    : { name: '', phaseId: defaultPhaseId(project), plannedOn: '', forecastOn: '' }
}

/** A new milestone goes in the phase the work is in, else the first. */
export function defaultPhaseId(project: ProjectDetail): string {
  const current = project.phases.find((p) => p.phase === project.currentPhase)
  return (current ?? project.phases[0])?.id ?? ''
}

export const baselineLocked = (project: ProjectDetail) => project.status !== 'planning'

/** "Pick a date between 5 Jan 2026 and 30 Jun 2027, or change the project's dates." */
export function plannedOutside(project: ProjectDetail, date: string): boolean {
  if (!date || !project.plannedStartOn || !project.plannedHandoverOn) return false
  return date < project.plannedStartOn || date > project.plannedHandoverOn
}

export const afterHandover = (project: ProjectDetail, forecast: string) =>
  Boolean(forecast && project.plannedHandoverOn && forecast > project.plannedHandoverOn)

type Parsed<T> = { ok: true; input: T } | { ok: false; problems: FieldProblems }

function problemsOf(issues: readonly { path: PropertyKey[]; message: string }[]): FieldProblems {
  const out: FieldProblems = {}
  for (const issue of issues) {
    const key = issue.path[0] as keyof MilestoneFields
    if (key && !out[key]) out[key] = issue.message
  }
  return out
}

export function createInput(project: ProjectDetail, f: MilestoneFields) {
  const parsed = createMilestoneInput.safeParse({
    projectId: project.id,
    expectedPlanVersion: project.planVersion,
    phaseId: f.phaseId,
    name: f.name,
    plannedOn: f.plannedOn,
    ...(f.forecastOn && f.forecastOn !== f.plannedOn && { forecastOn: f.forecastOn }),
  })
  return parsed.success
    ? ({ ok: true, input: parsed.data } as const)
    : ({ ok: false, problems: problemsOf(parsed.error.issues) } as const)
}

export function updateInput(project: ProjectDetail, m: MilestoneRow, f: MilestoneFields) {
  const parsed = updateMilestoneInput.safeParse({
    id: m.id,
    expectedPlanVersion: project.planVersion,
    ...(f.name !== m.name && { name: f.name }),
    ...(f.phaseId !== m.phaseId && { phaseId: f.phaseId }),
    ...(f.plannedOn !== m.plannedOn && { plannedOn: f.plannedOn }),
    ...(f.forecastOn !== m.forecastOn && { forecastOn: f.forecastOn }),
  })
  return parsed.success
    ? ({ ok: true, input: parsed.data } as const)
    : ({ ok: false, problems: problemsOf(parsed.error.issues) } as const)
}

export type { Parsed }

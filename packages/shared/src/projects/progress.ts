import { Decimal } from '../common/decimal'
import {
  BEHIND_POINTS,
  DEFAULT_PHASE_WEIGHTS,
  DUE_SOON_DAYS,
  type MilestoneStatus,
  PROJECT_PHASES,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUSES,
  type ProjectPhase,
  type ProjectStatus,
} from './catalog'

// The progress rules (plan §2), pure and shared: the forms, the server and the tests use these.
// Dates are calendar days "YYYY-MM-DD" in Lagos; percentages are Decimal, returned as "46.00".

// Calendar days live in days.ts (no Decimal), so the diary's light phone chunks can use them.
import { addDays, daysBetween } from './days'

export { addDays, daysBetween, lagosTodayIso } from './days'

const ORDER = new Map(PROJECT_PHASES.map((p, i) => [p, i]))

/** Phases (or anything with one) in catalog order. */
export function inPhaseOrder<T extends { phase: ProjectPhase }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (ORDER.get(a.phase) ?? 0) - (ORDER.get(b.phase) ?? 0))
}

/** A phase as the weights read it: with its budget (its BoQ total, "0.00" without items). */
type Weighable = { phase: ProjectPhase; budget: string }

/** The project's BoQ total is above 0, so its phases weigh their budgets (decision 0034). */
export function weighsByBudget(phases: readonly Weighable[]): boolean {
  return phases.reduce((a, p) => a.plus(p.budget), new Decimal(0)).gt(0)
}

/**
 * Each present phase's weight: its budget once the project's BoQ total is above 0 (a phase
 * without items weighs 0), else the default weight. Its SQL twin is weightOf() in
 * project-progress-sql.ts; the parity test keeps them equal.
 */
export function phaseWeights(phases: readonly Weighable[]): Map<ProjectPhase, Decimal> {
  const byBudget = weighsByBudget(phases)
  return new Map(
    phases.map((p) => [
      p.phase,
      byBudget ? new Decimal(p.budget) : new Decimal(DEFAULT_PHASE_WEIGHTS[p.phase]),
    ]),
  )
}

/** The present phases that weigh nothing because they have no BoQ items (the plan tab's note). */
export function unweightedPhases(phases: readonly Weighable[]): ProjectPhase[] {
  if (!weighsByBudget(phases)) return []
  return inPhaseOrder(phases.filter((p) => new Decimal(p.budget).isZero())).map((p) => p.phase)
}

function weightedPercent(
  phases: readonly Weighable[],
  share: (phase: ProjectPhase, index: number) => Decimal,
): string {
  const weights = phaseWeights(phases)
  let total = new Decimal(0)
  let done = new Decimal(0)
  phases.forEach((p, i) => {
    const w = weights.get(p.phase) ?? new Decimal(0)
    total = total.plus(w)
    done = done.plus(w.times(share(p.phase, i)))
  })
  if (total.isZero()) return '0.00'
  return done.div(total).times(100).toDecimalPlaces(2).toFixed(2)
}

/** Project % = Σ(weight × %) ÷ Σ weight over the present phases, to 0.01 ("46.00"). */
export function projectPercent(
  phases: readonly (Weighable & { percentComplete: number })[],
): string {
  return weightedPercent(phases, (_, i) => new Decimal(phases[i]?.percentComplete ?? 0).div(100))
}

type PlannedDates = { plannedStartOn: string | null; plannedEndOn: string | null }

/**
 * How far along a phase should be today, 0 to 1: even progress from its planned start, over
 * (end − start + 1 day). A phase without planned dates counts 0.
 */
export function plannedFraction(phase: PlannedDates, today: string): Decimal {
  if (!phase.plannedStartOn || !phase.plannedEndOn) return new Decimal(0)
  const span = daysBetween(phase.plannedStartOn, phase.plannedEndOn) + 1
  const elapsed = daysBetween(phase.plannedStartOn, today)
  const f = new Decimal(elapsed).div(Math.max(span, 1))
  return Decimal.max(0, Decimal.min(1, f))
}

/** A phase's planned % by today, "70.00". */
export function phasePlannedPercent(phase: PlannedDates, today: string): string {
  return plannedFraction(phase, today).times(100).toDecimalPlaces(2).toFixed(2)
}

/** Planned % by today, weighted as the project % is (worked out on read: it moves daily). */
export function plannedPercent(
  phases: readonly (Weighable & PlannedDates)[],
  today: string,
): string {
  return weightedPercent(phases, (_, i) => {
    const p = phases[i]
    return p ? plannedFraction(p, today) : new Decimal(0)
  })
}

export type MilestoneDates = { plannedOn: string; forecastOn: string; doneOn: string | null }

/**
 * `done` with a done date; else `late` once today or the forecast is past the planned date; else
 * `due_soon` when the forecast is within 7 days; else `scheduled`.
 */
export function milestoneStatus(m: MilestoneDates, today: string): MilestoneStatus {
  if (m.doneOn) return 'done'
  if (today > m.plannedOn || m.forecastOn > m.plannedOn) return 'late'
  if (m.forecastOn <= addDays(today, DUE_SOON_DAYS)) return 'due_soon'
  return 'scheduled'
}

/** Days late = max(today, forecast) − planned, for a late milestone; null otherwise. */
export function milestoneDaysLate(m: MilestoneDates, today: string): number | null {
  if (milestoneStatus(m, today) !== 'late') return null
  const latest = m.forecastOn > today ? m.forecastOn : today
  return daysBetween(m.plannedOn, latest)
}

/** Planned % ahead of done % by BEHIND_POINTS or more (both as rounded). */
export function behindByPoints(projectPct: string, plannedPct: string): boolean {
  return new Decimal(plannedPct).minus(projectPct).gte(BEHIND_POINTS)
}

/**
 * *Behind schedule*: any late milestone, or planned % − project % ≥ 10 points. `daysBehind` is
 * the most overdue milestone's days late ("Behind · 12 days"), null without one.
 */
export function scheduleOf(
  input: { projectPercent: string; plannedPercent: string },
  milestones: readonly MilestoneDates[],
  today: string,
): { behind: boolean; daysBehind: number | null } {
  let daysBehind: number | null = null
  for (const m of milestones) {
    const late = milestoneDaysLate(m, today)
    if (late !== null && (daysBehind === null || late > daysBehind)) daysBehind = late
  }
  const behind = daysBehind !== null || behindByPoints(input.projectPercent, input.plannedPercent)
  return { behind, daysBehind }
}

/** The first present phase under 100%, in catalog order; null when all are done. */
export function currentPhaseOf(
  phases: readonly { phase: ProjectPhase; percentComplete: number }[],
): ProjectPhase | null {
  return inPhaseOrder(phases).find((p) => p.percentComplete < 100)?.phase ?? null
}

/**
 * Consecutive spans in catalog order, sized by weight in whole days (largest remainder), covering
 * start → handover exactly. A phase rounded to no days sits on the day where it falls.
 */
export function suggestPhaseDates(
  start: string,
  handover: string,
  phases: readonly ProjectPhase[],
): { phase: ProjectPhase; plannedStartOn: string; plannedEndOn: string }[] {
  const ordered = inPhaseOrder(phases.map((phase) => ({ phase }))).map((p) => p.phase)
  const totalDays = Math.max(daysBetween(start, handover) + 1, 1)
  const weights = ordered.map((p) => new Decimal(DEFAULT_PHASE_WEIGHTS[p]))
  const sum = weights.reduce((a, w) => a.plus(w), new Decimal(0))
  const exact = weights.map((w) => (sum.isZero() ? new Decimal(0) : w.times(totalDays).div(sum)))
  const days = exact.map((e) => e.floor().toNumber())
  let left = totalDays - days.reduce((a, d) => a + d, 0)
  // Largest remainder first; ties go to the earlier phase.
  const byRemainder = exact
    .map((e, i) => ({ i, r: e.minus(e.floor()) }))
    .sort((a, b) => b.r.comparedTo(a.r) || a.i - b.i)
  for (const { i } of byRemainder) {
    if (left <= 0) break
    days[i] = (days[i] ?? 0) + 1
    left -= 1
  }
  let cursor = start
  return ordered.map((phase, i) => {
    const n = days[i] ?? 0
    if (n === 0) {
      const day = cursor > handover ? handover : cursor
      return { phase, plannedStartOn: day, plannedEndOn: day }
    }
    const span = { phase, plannedStartOn: cursor, plannedEndOn: addDays(cursor, n - 1) }
    cursor = addDays(cursor, n)
    return span
  })
}

const STATUS_INDEX = new Map(PROJECT_STATUSES.map((s, i) => [s, i]))

const FORWARD_LABELS: Partial<Record<ProjectStatus, string>> = {
  approved: 'Mark approved',
  in_construction: 'Start construction',
  completed: 'Mark completed',
  handed_over: 'Mark handed over',
}

const BACK_LABELS: Partial<Record<ProjectStatus, string>> = {
  planning: 'Back to planning',
  approved: 'Back to approved',
  in_construction: 'Back to construction',
  completed: 'Back to completed',
}

/**
 * A person moves the status one step forward or back; planning may skip straight to construction
 * (approved is only a label).
 */
export function canMoveStatus(from: ProjectStatus, to: ProjectStatus): boolean {
  const a = STATUS_INDEX.get(from) ?? 0
  const b = STATUS_INDEX.get(to) ?? 0
  if (Math.abs(a - b) === 1) return true
  return from === 'planning' && to === 'in_construction'
}

/** Leaving planning needs both planned dates (CHECK and service). */
export function statusNeedsDates(to: ProjectStatus): boolean {
  return to !== 'planning'
}

export type NextStatus = { status: ProjectStatus; label: string; needsConfirm: boolean }

/**
 * The header's moves, forward first. Mark completed asks to confirm while any phase is under
 * 100% ("3 phases aren't at 100%. Mark completed anyway?"), but isn't refused.
 */
export function nextStatuses(
  status: ProjectStatus,
  phases: readonly { percentComplete: number }[],
): NextStatus[] {
  const unfinished = phases.some((p) => p.percentComplete < 100)
  const out: NextStatus[] = []
  for (const to of PROJECT_STATUSES) {
    if (to === status || !canMoveStatus(status, to)) continue
    const forward = (STATUS_INDEX.get(to) ?? 0) > (STATUS_INDEX.get(status) ?? 0)
    const label = (forward ? FORWARD_LABELS[to] : BACK_LABELS[to]) ?? PROJECT_STATUS_LABELS[to]
    out.push({ status: to, label, needsConfirm: forward && to === 'completed' && unfinished })
  }
  return out.sort((a, b) => Number(isBack(status, a.status)) - Number(isBack(status, b.status)))
}

function isBack(from: ProjectStatus, to: ProjectStatus): boolean {
  return (STATUS_INDEX.get(to) ?? 0) < (STATUS_INDEX.get(from) ?? 0)
}

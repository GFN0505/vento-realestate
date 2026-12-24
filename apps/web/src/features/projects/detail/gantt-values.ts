import {
  BEHIND_POINTS,
  daysBetween,
  PHASE_LABELS,
  type ProjectDetail,
  type ProjectPhaseRow,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

/*
 * The Gantt-lite's geometry (plan §8): per phase a planned bar and the work done inside it,
 * placed as percentages of the project's span, a today line and month ticks. Pure, so tested.
 */

export type GanttBar = {
  id: string
  label: string
  /** Planned bar, % of the span; null without planned dates. */
  planned: { left: number; width: number } | null
  /** The phase's % done. */
  percent: number
  /** Planned % by today minus done ≥ 10 points: the only amber. */
  behind: boolean
  /** Everything the bar shows, in words, for screen readers and the list under it. */
  text: string
}

export type Gantt = {
  bars: GanttBar[]
  /** % of the span, null when today is outside it or there's no span. */
  today: number | null
  months: { label: string; left: number }[]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function phaseBehind(p: Pick<ProjectPhaseRow, 'plannedPercentToday' | 'percentComplete'>) {
  return Number(p.plannedPercentToday) - p.percentComplete >= BEHIND_POINTS
}

export function phaseText(p: ProjectPhaseRow): string {
  const parts = [`${PHASE_LABELS[p.phase]} · ${p.percentComplete}%`]
  if (p.plannedStartOn) parts.push(`planned ${Math.round(Number(p.plannedPercentToday))}% by today`)
  if (p.plannedStartOn && p.plannedEndOn) {
    parts.push(`${formatDate(p.plannedStartOn)} to ${formatDate(p.plannedEndOn)}`)
  }
  if (phaseBehind(p)) parts.push('behind')
  return parts.join(' · ')
}

export function ganttOf(
  project: Pick<ProjectDetail, 'phases' | 'plannedStartOn' | 'plannedHandoverOn'>,
  today: string,
): Gantt {
  const starts = project.phases.flatMap((p) => (p.plannedStartOn ? [p.plannedStartOn] : []))
  const ends = project.phases.flatMap((p) => (p.plannedEndOn ? [p.plannedEndOn] : []))
  const from = [project.plannedStartOn, ...starts].filter(Boolean).sort()[0] ?? null
  const to = [project.plannedHandoverOn, ...ends].filter(Boolean).sort().at(-1) ?? null
  const span = from && to ? daysBetween(from, to) + 1 : 0
  const at = (date: string) => (span ? (daysBetween(from as string, date) / span) * 100 : 0)

  const bars = project.phases.map((p) => ({
    id: p.id,
    label: PHASE_LABELS[p.phase],
    planned:
      span && p.plannedStartOn && p.plannedEndOn
        ? {
            left: at(p.plannedStartOn),
            width: Math.max(
              ((daysBetween(p.plannedStartOn, p.plannedEndOn) + 1) / span) * 100,
              0.8,
            ),
          }
        : null,
    percent: p.percentComplete,
    behind: phaseBehind(p),
    text: phaseText(p),
  }))

  const months: Gantt['months'] = []
  if (from && to && span) {
    let cursor = `${from.slice(0, 7)}-01`
    if (cursor < from) cursor = nextMonth(cursor)
    const step = Math.max(1, Math.ceil(span / 30 / 12))
    for (let i = 0; cursor <= to; i += 1, cursor = nextMonth(cursor)) {
      if (i % step !== 0) continue
      const m = MONTHS[Number(cursor.slice(5, 7)) - 1]
      const label = cursor.slice(5, 7) === '01' ? `${m} ${cursor.slice(0, 4)}` : `${m}`
      const left = at(cursor)
      const prev = months.at(-1)
      // A label that would run into the one before it, or off the end, is left out.
      if (prev && left < prev.left + labelWidth(prev.label)) continue
      if (left + labelWidth(label) > 100) continue
      months.push({ label, left })
    }
  }
  const todayAt = span && from && to && today >= from && today <= to ? at(today) : null
  return { bars, today: todayAt, months }
}

/**
 * Room a month label takes, as % of the track at its narrowest (the 560 px box less the phase
 * column): "Jan 2027" about 44 px, "Feb" about 22 px, each with a little air.
 */
export function labelWidth(label: string): number {
  return label.length > 3 ? 11 : 6.5
}

function nextMonth(date: string): string {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7))
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

import {
  type MilestoneStatus,
  PHASE_LABELS,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  type ProjectRow,
  type ProjectStatus,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate, formatDayMonth } from '@vento/ui/lib/format'
import type { ProjectsFilter } from './projects-search'

/*
 * Every word Projects shows (spec "UI copy"), in one place, so the list, the page, the sheets,
 * ⌘K, the filter and Home read the same. No zod and no decimal.js here: the list imports it.
 */

export const PROJECTS_TITLE = 'Projects'

/** Spec "Status labels". */
export const PROJECT_STATUS_TONE: Readonly<Record<ProjectStatus, StatusTone>> = {
  planning: 'slate',
  approved: 'blue',
  in_construction: 'blue',
  completed: 'emerald',
  handed_over: 'slate',
}

/** The badge a project wears: archived wins over its status. */
export function projectBadge(p: Pick<ProjectRow, 'status' | 'archivedAt'>): {
  label: string
  tone: StatusTone
} {
  if (p.archivedAt) return { label: 'Archived', tone: 'slate' }
  return { label: PROJECT_STATUS_LABELS[p.status], tone: PROJECT_STATUS_TONE[p.status] }
}

/** "Behind · 12 days" (amber), "Behind schedule" without a late milestone, "On track" (blue). */
export function scheduleChip(schedule: ProjectRow['schedule']): {
  label: string
  tone: StatusTone
} {
  if (!schedule.behind) return { label: 'On track', tone: 'blue' }
  const days = schedule.daysBehind
  return {
    label: days ? `Behind · ${days} ${days === 1 ? 'day' : 'days'}` : 'Behind schedule',
    tone: 'amber',
  }
}

/** A planning or finished project has no schedule to keep. */
export const showsSchedule = (p: Pick<ProjectRow, 'status' | 'archivedAt'>): boolean =>
  !p.archivedAt && (p.status === 'approved' || p.status === 'in_construction')

/**
 * "46%" from "46.00", "48%" from "47.50": people read whole numbers; the decimals stay in the
 * sums. Never "100%" for work that isn't finished.
 */
export function percentText(value: string): string {
  const n = Number(value)
  return `${n < 100 ? Math.min(99, Math.round(n)) : Math.round(n)}%`
}

/** Update progress refuses a done date after today. */
export const FUTURE_DONE_DATE = 'Enter a date on or before today.'

export const projectTypeLabel = (p: Pick<ProjectRow, 'type'>) => PROJECT_TYPE_LABELS[p.type]

/** "Ajah · Eti-Osa LGA"; the area is left out when it repeats the LGA. */
export function placeLine(location: ProjectRow['location']): string {
  const area = location.area && location.area !== location.lga ? location.area : null
  return [area, `${location.lga} LGA`].filter(Boolean).join(' · ')
}

/** The list's Phase column: "Superstructure", "All phases done". */
export const phaseText = (p: Pick<ProjectRow, 'currentPhase'>): string =>
  p.currentPhase ? PHASE_LABELS[p.currentPhase] : 'All phases done'

/** "4 Nov" this year, "4 Nov 2027" otherwise. */
export const shortDate = (date: string, today: string) =>
  date.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(date) : formatDate(date)

export const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

/** Spec "Milestones": "30 Nov → 12 Dec" when the forecast moved, else "30 Nov". */
export function milestoneDates(
  m: { plannedOn: string; forecastOn: string; doneOn?: string | null },
  today: string,
): string {
  if (m.doneOn) return `Done ${formatDate(m.doneOn)}`
  const planned = shortDate(m.plannedOn, today)
  return m.forecastOn === m.plannedOn ? planned : `${planned} → ${shortDate(m.forecastOn, today)}`
}

export const MILESTONE_TONE: Readonly<Record<MilestoneStatus, StatusTone>> = {
  done: 'emerald',
  late: 'amber',
  due_soon: 'amber',
  scheduled: 'blue',
}

/** "12 days late", "Due soon", "Scheduled", "Done". */
export function milestoneBadge(m: { status: MilestoneStatus; daysLate: number | null }): {
  label: string
  tone: StatusTone
} {
  if (m.status === 'late' && m.daysLate)
    return { label: `${daysText(m.daysLate)} late`, tone: 'amber' }
  const labels = { done: 'Done', late: 'Late', due_soon: 'Due soon', scheduled: 'Scheduled' }
  return { label: labels[m.status], tone: MILESTONE_TONE[m.status] }
}

/** The list's Next milestone line: "Roof slab · Block C · 30 Nov → 12 Dec". */
export function nextMilestoneLine(p: Pick<ProjectRow, 'nextMilestone'>, today: string): string {
  const m = p.nextMilestone
  return m ? `${m.name} · ${milestoneDates(m, today)}` : 'No milestones ahead'
}

/** "4 projects · 3 in construction · 1 in planning · 1 behind": the projects on the plan. */
export function projectsSummaryLine(counts: {
  active: number
  inConstruction: number
  planning: number
  behind: number
}): string {
  const parts = [`${counts.active} ${counts.active === 1 ? 'project' : 'projects'}`]
  if (counts.inConstruction > 0) parts.push(`${counts.inConstruction} in construction`)
  if (counts.planning > 0) parts.push(`${counts.planning} in planning`)
  if (counts.behind > 0) parts.push(`${counts.behind} behind`)
  return parts.join(' · ')
}

export const PROJECT_FILTER_CHIPS: readonly { value: ProjectsFilter | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'in_construction', label: 'In construction' },
  { value: 'behind', label: 'Behind' },
  { value: 'planning', label: 'Planning' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
]

export const PROJECTS_COPY = {
  newProject: 'New project',
  editProject: 'Edit project',
  search: 'Search projects',
  empty:
    "No projects yet. A project holds a development's phases, progress, site diary and purchases.",
  filteredEmpty: 'No projects match these filters.',
  archivedEmpty: 'No archived projects.',
  clearFilters: 'Clear filters',
  loadError: "Projects couldn't load. Check your connection and try again.",
  projectLoadError: "This project couldn't load. Check your connection and try again.",
  notFound: "This project doesn't exist, or it's in a company you can't see.",
  offline: "You're offline. Changes can be saved when you're back online.",
  updateProgress: 'Update progress',
  addMilestone: 'Add milestone',
  editPhases: 'Edit phases',
  linkParcel: 'Link parcel',
  archived: 'Project archived',
  restored: 'Project restored',
  noPermission: 'Only project managers can update progress. Ask your organization owner.',
  viewOnly: 'You can view this project. Ask an owner to change it.',
} as const

export const createdToast = (name: string) => `${name} created`
export const savedToast = (name: string) => `${name} saved`

/** The name hint: "There's already a project called Victoria Gardens Phase 2." + Open it. */
export const nameTakenText = (name: string) => `There's already a project called ${name}.`

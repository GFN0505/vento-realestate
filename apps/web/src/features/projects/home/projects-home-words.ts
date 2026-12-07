import {
  byDueThenImpact,
  DIARY_DELAY_REASON_LABELS,
  ENCUMBRANCE_LABELS,
  ENCUMBRANCE_WORDS,
  ISSUE_TYPE_LABELS,
  ISSUE_TYPES,
  type ProjectQueueItem,
  type ProjectsHome,
  type SiteQueueItem,
  timeLostText,
} from '@vento/shared'
import type { HomeQueueItem } from '@/features/shell/home-queue'
import { daysText, shortDate } from '../project-words'
import { procurementQueueRow } from './procurement-home-words'

/*
 * Projects' words on Home (spec "Role homes"): the PM's queue, *Needs attention* items and the
 * tiles' lines. The rows say what, on which project, and when; their link says where to act.
 */

export type QueueLink =
  | { kind: 'project'; projectId: string; progress: boolean }
  | { kind: 'parcel'; parcelId: string }
  | { kind: 'new_entry'; projectId: string }
  | { kind: 'issue'; projectId: string; issueId: string }
  | { kind: 'po'; poId: string }
  | { kind: 'receive'; poId: string }
  | { kind: 'raise_po'; projectId: string; requestId: string }
  | { kind: 'vendor'; vendorId: string }

export type ProjectQueueRow = HomeQueueItem & { link: QueueLink; sortOn: string | null }

/** "due today", "due tomorrow", "due in 5 days". */
export const dueInText = (days: number) =>
  days <= 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${daysText(days)}`

/** "Court order on Plot 22 blocks new sales on Lekki Pearl", the parcel unnamed when hidden. */
export function blockedTitle(item: Extract<ProjectQueueItem, { kind: 'parcel_blocked' }>): string {
  return item.parcelName
    ? `${ENCUMBRANCE_LABELS[item.encumbranceType]} on ${item.parcelName} blocks new sales on ${item.projectName}`
    : `A ${ENCUMBRANCE_WORDS[item.encumbranceType]} on a parcel in a company you can't see blocks new sales on ${item.projectName}`
}

/**
 * One queue row per item, in the server's order (due date, then impact). `canViewLand` decides
 * whether a blocked parcel opens the parcel or the project.
 */
export function projectQueueRow(
  item: ProjectQueueItem,
  today: string,
  canViewLand: boolean,
): ProjectQueueRow {
  const toProject = (progress: boolean): QueueLink => ({
    kind: 'project',
    projectId: item.projectId,
    progress,
  })
  switch (item.kind) {
    case 'milestone_late':
      return {
        key: `late:${item.milestoneId}`,
        title: `${item.milestoneName} is ${daysText(item.days)} late`,
        meta: item.projectName,
        due: { text: `Due ${shortDate(item.due, today)}`, tone: item.tone, badge: 'Late' },
        action: 'Update progress',
        link: toProject(true),
        sortOn: item.due,
      }
    case 'milestone_late_major':
      return {
        key: `late:${item.milestoneId}`,
        title: `${item.milestoneName} · ${item.projectName}`,
        meta: `${daysText(item.days)} late`,
        due: { text: `Due ${shortDate(item.due, today)}`, tone: item.tone, badge: 'Late' },
        action: 'Open project',
        link: toProject(false),
        sortOn: item.due,
      }
    case 'milestone_due':
      return {
        key: `due:${item.milestoneId}`,
        title: `${item.milestoneName} ${dueInText(item.days)}`,
        meta: item.projectName,
        due: { text: shortDate(item.due, today), tone: item.tone, badge: 'Due soon' },
        action: 'Update progress',
        link: toProject(true),
        sortOn: item.due,
      }
    case 'parcel_blocked': {
      const parcel = canViewLand && item.parcelId ? item.parcelId : null
      return {
        key: `blocked:${item.projectId}:${item.parcelId ?? item.encumbranceType}`,
        title: blockedTitle(item),
        meta: "Building work isn't affected",
        due: {
          text: item.due ? `Since ${shortDate(item.due, today)}` : 'Active',
          tone: 'rose',
          badge: 'Blocker',
        },
        action: parcel ? 'View parcel' : 'Open project',
        link: parcel ? { kind: 'parcel', parcelId: parcel } : toProject(false),
        sortOn: item.due,
      }
    }
  }
}

/** "Scaffold…" → "scaffold…" mid-sentence; "PPE…" stays as it is. */
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s)

/**
 * Slice 2's PM queue rows (plan §8): "No diary yesterday on Victoria Gardens Ph 2" → **Add diary
 * entry**; "Safety issue open 3 days · scaffold, Block B" → **Open issue**.
 */
export function siteQueueRow(item: SiteQueueItem, today: string): ProjectQueueRow {
  if (item.kind === 'diary_missing') {
    return {
      key: `diary:${item.projectId}`,
      title: `No diary yesterday on ${item.projectName}`,
      meta: 'Add what happened on site, up to 7 days back',
      due: { text: shortDate(item.due, today), tone: item.tone, badge: 'Missing' },
      action: 'Add diary entry',
      link: { kind: 'new_entry', projectId: item.projectId },
      sortOn: item.due,
    }
  }
  const where = [lower(item.description), item.areaName].filter(Boolean).join(', ')
  const kind = `${ISSUE_TYPE_LABELS[item.issueType]} issue`
  const age = item.days <= 0 ? 'raised today' : `open ${daysText(item.days)}`
  return {
    key: `issue:${item.issueId}`,
    title: `${kind} ${age} · ${where}`,
    meta: item.projectName,
    due: {
      text: `Raised ${shortDate(item.due, today)}`,
      tone: item.tone,
      badge: ISSUE_TYPE_LABELS[item.issueType],
    },
    action: 'Open issue',
    link: { kind: 'issue', projectId: item.projectId, issueId: item.issueId },
    sortOn: item.due,
  }
}

type Pm = NonNullable<ProjectsHome['pm']>

/**
 * The PM's queue: slice 1's items, the site diary's and purchasing's in one list, by due date,
 * then impact (plan §8, the shared `byDueThenImpact`), with how many are open in all.
 */
export function pmQueue(
  pm: Pick<Pm, 'queue' | 'siteQueue'> & { procurement?: Pm['procurement'] },
  today: string,
  canViewLand: boolean,
  /** Delivery rows offer Receive goods to those who may receive (projects.create). */
  canReceive = false,
): { rows: ProjectQueueRow[]; total: number } {
  const site = pm.siteQueue
  const buying = pm.procurement?.queue
  const rows = [
    ...pm.queue.items.map((item) => ({ item, row: projectQueueRow(item, today, canViewLand) })),
    ...(site?.items ?? []).map((item) => ({ item, row: siteQueueRow(item, today) })),
    ...(buying?.items ?? []).map((item) => ({
      item,
      row: procurementQueueRow(item, today, canReceive),
    })),
  ]
    .sort((a, b) => byDueThenImpact(a.item, b.item))
    .map((r) => r.row)
  return { rows, total: pm.queue.total + (site?.total ?? 0) + (buying?.total ?? 0) }
}

/** *On site today*: "Yesterday 79 · 2 delays this week". */
export function onSiteDetail(onSite: NonNullable<Pm['onSite']>): string {
  const delays =
    onSite.delaysThisWeek === 0
      ? 'no delays this week'
      : `${onSite.delaysThisWeek} ${onSite.delaysThisWeek === 1 ? 'delay' : 'delays'} this week`
  return `Yesterday ${onSite.yesterdayWorkers.toLocaleString('en-NG')} · ${delays}`
}

/** *Open issues*: "1 safety, 2 quality". */
export function issuesDetail(byType: NonNullable<Pm['issues']>['byType']): string {
  return ISSUE_TYPES.filter((t) => byType[t] > 0)
    .map((t) => `${byType[t]} ${t}`)
    .join(', ')
}

/** *Today on site*: "Delay: materials · full day". */
export function todayDelayText(delay: {
  reason: keyof typeof DIARY_DELAY_REASON_LABELS
  minutesLost: number
}) {
  return `Delay: ${DIARY_DELAY_REASON_LABELS[delay.reason].toLowerCase()} · ${timeLostText(delay.minutesLost)}`
}

/** The PM tile: "Plan 52% · 12 days behind", "Plan 52% · on track". */
export function progressDetail(focus: {
  plannedPercent: string
  behind: boolean
  daysBehind: number | null
}): string {
  const plan = `Plan ${Math.round(Number(focus.plannedPercent))}%`
  if (!focus.behind) return `${plan} · on track`
  return focus.daysBehind ? `${plan} · ${daysText(focus.daysBehind)} behind` : `${plan} · behind`
}

/** "1 of 3 behind plan", "All 3 on track". */
export function behindOfText(behind: number, count: number): string {
  if (behind === 0) return count === 1 ? 'On track' : `All ${count} on track`
  return `${behind} of ${count} behind plan`
}

/** The MD tile: "4 active · 1 behind plan". */
export function completionDetail(active: number, behind: number): string {
  return behind > 0 ? `${active} active · ${behind} behind plan` : `${active} active · on track`
}

export const PROJECTS_HOME_COPY = {
  firstProject: 'Create your first project',
  noProjects: 'No projects yet',
  loadError: "Projects couldn't load. Check your connection and try again.",
  milestonesTitle: 'Milestones next 30 days',
  milestonesEmpty: 'No milestones in the next 30 days.',
  todayTitle: 'Today on site',
  todayEmpty: 'No entries yet today.',
  viewDiary: 'View site diary',
  noDiaryToday: 'No diary yet today',
  addEntry: 'Add diary entry',
  noIssues: 'No open issues',
  viewAll: 'View all',
  nothingWaiting: 'Nothing waiting',
  newPo: 'New purchase order',
} as const

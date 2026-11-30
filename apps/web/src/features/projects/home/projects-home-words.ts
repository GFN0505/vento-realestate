import { ENCUMBRANCE_LABELS, ENCUMBRANCE_WORDS, type ProjectQueueItem } from '@vento/shared'
import type { HomeQueueItem } from '@/features/shell/home-queue'
import { daysText, shortDate } from '../project-words'

/*
 * Projects' words on Home (spec "Role homes"): the PM's queue, *Needs attention* items and the
 * tiles' lines. The rows say what, on which project, and when; their link says where to act.
 */

export type QueueLink =
  | { kind: 'project'; projectId: string; progress: boolean }
  | { kind: 'parcel'; parcelId: string }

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
  viewAll: 'View all',
} as const

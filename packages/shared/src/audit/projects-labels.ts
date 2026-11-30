import { PROJECT_STATUS_LABELS, type ProjectStatus } from '../projects/catalog'

// Projects & site audit events in plain words. With the project's name (the audit log) the
// sentence ends "· Victoria Gardens Phase 2"; without it (the project's own Activity) it stops.

type Event = {
  targetLabel: string | null
  metadata: Readonly<Record<string, unknown>> | null
}

const text = (e: Event, key: string): string | null => {
  const v = e.metadata?.[key]
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

const onProject = (words: string, e: Event): string =>
  e.targetLabel ? `${words} · ${e.targetLabel}` : words

const FORWARD: Partial<Record<ProjectStatus, string>> = {
  approved: 'Marked approved',
  in_construction: 'Started construction',
  completed: 'Marked completed',
  handed_over: 'Marked handed over',
}

function statusWords(e: Event): string {
  const to = text(e, 'status') as ProjectStatus | null
  const label = to ? PROJECT_STATUS_LABELS[to] : undefined
  if (!to || !label) return 'Changed the status'
  if (e.metadata?.back === true) return `Moved back to ${label.toLowerCase()}`
  return FORWARD[to] ?? `Moved to ${label.toLowerCase()}`
}

/** "parcel Plot 22, Folu Ayo", "parcel P-0012", or the hidden wording Activity sets. */
function parcelWords(e: Event, verb: 'Linked' | 'Unlinked'): string {
  if (e.metadata?.parcelHidden === true) return `${verb} a parcel in a company you can't see`
  const name = text(e, 'parcelName') ?? text(e, 'parcelReference')
  return name ? `${verb} parcel ${name}` : `${verb} a parcel`
}

const milestone = (e: Event): string | null => text(e, 'milestoneName')

const files = (n: unknown): string =>
  typeof n === 'number' && Number.isInteger(n) && n > 0
    ? ` · ${n === 1 ? '1 file' : `${n} files`}`
    : ''

export const projectsWhat = {
  created: (e: Event): string =>
    e.targetLabel ? `Created project ${e.targetLabel}` : 'Created the project',
  updated: (e: Event): string => onProject('Changed the project details', e),
  statusChanged: (e: Event): string => onProject(statusWords(e), e),
  parcelLinked: (e: Event): string => onProject(parcelWords(e, 'Linked'), e),
  parcelUnlinked: (e: Event): string => onProject(parcelWords(e, 'Unlinked'), e),
  phasesChanged: (e: Event): string => onProject('Changed the phases', e),
  progressUpdated: (e: Event): string => {
    const phase = text(e, 'phaseLabel')
    if (e.metadata?.undo === true) {
      return onProject(phase ? `Undid the ${phase} progress update` : 'Undid a progress update', e)
    }
    return onProject(phase ? `Updated ${phase} progress` : 'Updated progress', e)
  },
  milestoneCreated: (e: Event): string => {
    const m = milestone(e)
    return onProject(m ? `Added milestone ${m}` : 'Added a milestone', e)
  },
  milestoneUpdated: (e: Event): string => {
    const m = milestone(e)
    return onProject(m ? `Changed milestone ${m}` : 'Changed a milestone', e)
  },
  milestoneRemoved: (e: Event): string => {
    const m = milestone(e)
    return onProject(m ? `Removed milestone ${m}` : 'Removed a milestone', e)
  },
  milestoneDone: (e: Event): string => {
    const m = milestone(e)
    const words = m ? `Marked ${m} done` : 'Marked a milestone done'
    return onProject(`${words}${files(e.metadata?.evidenceCount)}`, e)
  },
  milestoneUndone: (e: Event): string => {
    const m = milestone(e) ?? 'a milestone'
    if (e.metadata?.undo === true) return onProject(`Undid ${m} done`, e)
    const reason = text(e, 'reason')
    const words = `Reopened ${m}`
    return reason ? `${onProject(words, e)} · ${reason}` : onProject(words, e)
  },
  linkIssued: (e: Event): string => {
    const verb = text(e, 'disposition') === 'inline' ? 'Previewed' : 'Downloaded'
    return onProject(`${verb} milestone evidence`, e)
  },
}

import { ISSUE_TYPE_LABELS, type IssueStatus, type IssueType } from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'

/*
 * Issues' words (spec UI copy, Issues): "Safety", "Quality", "Other" (always with their words,
 * never colour alone), "Open 3 days", "Resolved by Kunle Ojo, 1 Dec 2026".
 */

/** Safety rose, Quality amber, Other slate; a resolved issue is emerald whatever its type. */
export function issueTone(type: IssueType, status: IssueStatus = 'open'): StatusTone {
  if (status === 'resolved') return 'emerald'
  return type === 'safety' ? 'rose' : type === 'quality' ? 'amber' : 'slate'
}

/** The badge: "Safety", or "Safety · resolved". */
export function issueBadgeText(type: IssueType, status: IssueStatus = 'open'): string {
  return status === 'resolved' ? `${ISSUE_TYPE_LABELS[type]} · resolved` : ISSUE_TYPE_LABELS[type]
}

/** "Open today", "Open 1 day", "Open 3 days". */
export function openForText(days: number): string {
  if (days <= 0) return 'Open today'
  return days === 1 ? 'Open 1 day' : `Open ${days} days`
}

/** "Resolved by Kunle Ojo, 1 Dec 2026". */
export function resolvedText(issue: {
  resolvedBy: { name: string } | null
  resolvedAt: string | null
}): string | null {
  if (!issue.resolvedAt) return null
  const by = issue.resolvedBy ? ` by ${issue.resolvedBy.name}` : ''
  return `Resolved${by}, ${formatDate(issue.resolvedAt)}`
}

/** The Open and Resolved chips' empty lines. */
export function issuesEmptyText(
  status: 'open' | 'resolved' | 'all',
  typed: boolean,
  project: boolean,
): string {
  if (typed) return 'No issues of this kind here.'
  if (status === 'resolved') return 'No resolved issues yet.'
  if (status === 'all') return project ? 'No issues on this project yet.' : 'No issues yet.'
  return project ? 'No open issues on this project.' : 'No open issues.'
}

export const ISSUE_STATUS_CHIPS = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
] as const

export const ISSUE_COPY = {
  title: 'Open issues',
  resolve: 'Resolve',
  reopen: 'Reopen',
  resolved: 'Issue resolved',
  reopened: 'Issue reopened',
  openEntry: 'Open entry',
  loadError: "Issues couldn't load. Check your connection and try again.",
  gone: "This issue isn't available. It may be in a project you can't see.",
  loadOneError: "This issue couldn't load. Check your connection and try again.",
  howToRaise: 'Issues are raised inside a diary entry, under Report an issue.',
} as const

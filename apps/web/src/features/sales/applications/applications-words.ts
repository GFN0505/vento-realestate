import {
  APPLICATION_CHIP_LABELS,
  APPLICATION_STATUS_LABELS,
  APPLICATION_WORDS,
  type ApplicationRow,
  type ApplicationStatus,
} from '@vento/shared'
import { formatDate } from '@/lib/format'
import { APPLICATION_CHIP_VALUES, type ApplicationsChip } from './applications-search'

// Applications' words (Sales spec UI copy, slice 4 plan §8). Fixed sentences the API, the public
// page and the PDF share come from APPLICATION_WORDS.

export const APPLICATIONS_COPY = {
  title: 'Applications',
  send: 'Send application form',
  search: 'Search names or APP numbers',
  empty: APPLICATION_WORDS.emptyList,
  filteredEmpty: 'No applications match these filters.',
  clearFilters: 'Clear filters',
  loadError: "Applications couldn't load. Check your connection and try again.",
  noName: 'No name given',
  sendAgain: 'Send again',
  withdraw: 'Withdraw link',
} as const

export const CHIPS: readonly { value: 'all' | ApplicationsChip; label: string }[] = [
  { value: 'all', label: 'All' },
  ...APPLICATION_CHIP_VALUES.map((value) => ({ value, label: APPLICATION_CHIP_LABELS[value] })),
]

type Tone = 'slate' | 'amber' | 'emerald' | 'rose'

/** DESIGN-NOTES: Sent slate, To review amber, Accepted emerald, Declined rose, the rest slate. */
const TONES: Record<ApplicationStatus, Tone> = {
  sent: 'slate',
  submitted: 'amber',
  accepted: 'emerald',
  declined: 'rose',
  expired: 'slate',
  withdrawn: 'slate',
}

export function statusBadge(status: ApplicationStatus): { tone: Tone; label: string } {
  return { tone: TONES[status], label: APPLICATION_STATUS_LABELS[status] }
}

/** "12 applications · 2 to review", from the list's total and its count waiting. */
export function applicationsLine(total: number, toReview: number): string {
  const all = `${total.toLocaleString('en-NG')} ${total === 1 ? 'application' : 'applications'}`
  return toReview > 0 ? `${all} · ${toReview.toLocaleString('en-NG')} to review` : all
}

/** "Applications · 2" for screen readers too; nothing after the word at zero. */
export function applicationsTabLabel(toReview: number | null): string {
  return toReview ? `Applications · ${toReview}` : 'Applications'
}

/**
 * What a row says under its status: when the link ends, when it came in, when it was decided,
 * what replaced it. Erased rows say so instead of naming anyone.
 */
export function statusDetail(row: ApplicationRow): string | null {
  if (row.erasedAt) return `Details erased ${formatDate(row.erasedAt)}`
  switch (row.status) {
    case 'sent':
      return `Expires ${formatDate(row.expiresAt)}`
    case 'submitted':
      return row.submittedAt ? `Submitted ${formatDate(row.submittedAt)}` : null
    case 'accepted':
    case 'declined':
      return row.decidedAt ? formatDate(row.decidedAt) : null
    case 'expired':
      return `Ended ${formatDate(row.expiresAt)}`
    case 'withdrawn':
      if (row.replacedBy) return `Replaced by ${row.replacedBy.number}`
      return row.withdrawnReason === 'locked' ? 'Locked after too many tries' : null
  }
}

/** The applicant as a row names them: their name, or a quiet "No name given". */
export function applicantText(row: ApplicationRow): string | null {
  return row.erasedAt ? null : row.applicantName
}

/** Send again works while the link is open or after it ran out, never once it's used or ended. */
export const canSendAgain = (row: ApplicationRow) =>
  !row.erasedAt && (row.status === 'sent' || row.status === 'expired')

export const canWithdraw = (row: ApplicationRow) => !row.erasedAt && row.status === 'sent'

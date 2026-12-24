import {
  APPLICATION_CHIP_LABELS,
  APPLICATION_CHIPS,
  APPLICATION_STATUS_LABELS,
  APPLICATION_WORDS,
  type ApplicationChip,
  type ApplicationRow,
  type ApplicationStatus,
  applicationExpiryText,
  firstName,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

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

export const CHIPS: readonly { value: 'all' | ApplicationChip; label: string }[] = [
  { value: 'all', label: 'All' },
  ...APPLICATION_CHIPS.map((value) => ({ value, label: APPLICATION_CHIP_LABELS[value] })),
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

/**
 * What **Share** sends with the link, from the company first (ux-writing: messages to buyers):
 * "Victoria Gardens Dev. Ltd: Hello Zainab, here is your application form for Parkview
 * Residences. It works once and expires on 28 Dec."
 */
export function shareText(o: {
  name: string | null
  project: string
  company: string | null
  expiresAt: string
}): string {
  const hello = o.name ? `Hello ${firstName(o.name)}` : 'Hello'
  const body = `${hello}, here is your application form for ${o.project}. It works once and expires on ${applicationExpiryText(o.expiresAt)}.`
  return o.company ? `${o.company}: ${body}` : body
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

/**
 * Send again (the API's rule, mirrored so the ⋯ only shows when it works): from an open link, one
 * that ran out or one a person withdrew; never from a link locked after refused tries, one
 * already sent again, an erased one or one that was used.
 */
export function canSendAgain(row: ApplicationRow): boolean {
  if (row.erasedAt || row.replacedBy) return false
  if (row.status === 'withdrawn') return row.withdrawnReason === 'person'
  return row.status === 'sent' || row.status === 'expired'
}

export const canWithdraw = (row: ApplicationRow) => !row.erasedAt && row.status === 'sent'

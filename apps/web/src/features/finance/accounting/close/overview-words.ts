import {
  type CloseOverview,
  dueDateText,
  lockedThroughText,
  monthName,
  type OverviewRow,
  spanLabel,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { reopeningText } from './close-words'

// Month locking's All companies words (Finance slice 6 plan §7 "All companies"): the rows, the
// header and the Lock many sheet. "Company", never "entity" (decision 0018).

export const OVERVIEW_COPY = {
  allCompanies: 'All companies',
  loadError: "Month locking couldn't load.",
  noCompanies: 'No companies yet. Add one in Settings, then start its books here.',
  companies: 'Companies',
  toLock: 'Companies to lock',
  skipped: 'Won’t be locked',
  listError: "The checklist couldn't load.",
  listErrorSkip: "Its checklist couldn't load. Lock it on its own.",
  allDone: 'All done',
  nothingLocked: 'Nothing locked yet',
  noneToLock: 'No company can be locked now.',
  allFailed: "The checklists couldn't load. Try again on each company.",
  couldntCheck: "Couldn't check",
  close: 'Close',
  reopening: 'Reopening needs approval, and is logged.',
  wontLock: 'Won’t be locked',
  results: 'What happened',
  done: 'Done',
  lockedRow: 'Locked',
  alreadyRow: 'Already locked',
  skippedRow: 'Skipped',
  loading: 'Loading the checklists…',
  offline: "You're offline. Lock once you're back online.",
} as const

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "2 open items" / "All done", beside a company in the Lock many sheet. */
export const openItemsText = (open: number): string =>
  open === 0 ? OVERVIEW_COPY.allDone : plural(open, 'open item', 'open items')

/** True when the company's lock already covers the month (nothing left to lock). */
export const coversMonth = (row: OverviewRow, through: string | null): boolean =>
  through !== null && row.lockedThrough !== null && row.lockedThrough >= through

/** Under the name: "Locked through 31 Oct 2026", "Nothing locked yet", or nothing before the books. */
export function rowLockText(row: OverviewRow): string | null {
  if (row.state === 'not_started' || row.state === 'sent') return null
  return row.lockedThrough ? lockedThroughText(row.lockedThrough) : OVERVIEW_COPY.nothingLocked
}

/**
 * Why a company can't take this month's lock, in short words for its row and for the sheet's
 * "Won't be locked"; null when it can (its `next` span is set).
 */
export function rowWhyText(row: OverviewRow, overview: CloseOverview): string | null {
  if (row.next) return null
  if (coversMonth(row, overview.through) && row.lockedThrough) {
    return `Already locked through ${dueDateText(row.lockedThrough)}.`
  }
  switch (row.blocked) {
    case 'not_started':
      return "Its books haven't started."
    case 'sent':
      return 'Its opening balances are waiting for approval.'
    case 'posting':
      return "Still posting records. Lock once it's done."
    case 'stopped':
      return 'Posting records stopped. Fix it in Books settings, then lock.'
    case 'reopen_waiting':
      return row.reopenWaiting
        ? `${reopeningText(row.reopenWaiting.from)} is waiting for approval.`
        : 'Reopening is waiting for approval.'
    case 'archived':
      return 'Archived.'
    default:
      // Books that start on or after the month's end: nothing in it to lock.
      return overview.label ? `Its books start after ${overview.label}.` : null
  }
}

export type RowBadge = { tone: StatusTone; label: string }

/** The row's state at a glance (dot and label, never colour alone). */
export function rowBadge(
  row: OverviewRow,
  overview: CloseOverview,
  open: number | undefined,
  failed = false,
): RowBadge {
  if (row.next) {
    if (open === undefined)
      return failed
        ? { tone: 'amber', label: OVERVIEW_COPY.couldntCheck }
        : { tone: 'slate', label: 'Checking' }
    return open === 0
      ? { tone: 'blue', label: 'Ready to lock' }
      : { tone: 'amber', label: plural(open, 'open item', 'open items') }
  }
  if (coversMonth(row, overview.through)) return { tone: 'emerald', label: 'Locked' }
  switch (row.blocked) {
    case 'not_started':
      return { tone: 'slate', label: 'Not started' }
    case 'sent':
      return { tone: 'amber', label: 'Waiting for approval' }
    case 'posting':
      return { tone: 'blue', label: 'Posting' }
    case 'stopped':
      return { tone: 'amber', label: 'Posting stopped' }
    case 'reopen_waiting':
      return { tone: 'amber', label: 'Reopen waiting' }
    default:
      return { tone: 'slate', label: 'Nothing to lock' }
  }
}

/** The header's line: "1 of 4 companies locked through 30 Nov 2026". */
export function overviewLine(overview: CloseOverview): string | null {
  if (!overview.through || overview.rows.length === 0) return null
  const done = overview.rows.filter((r) => coversMonth(r, overview.through)).length
  const of = overview.rows.length
  return `${done} of ${plural(of, 'company', 'companies')} locked through ${dueDateText(overview.through)}`
}

/** The header's Lock and the sheet's: "Lock November". */
export const lockMonthLabel = (through: string): string => `Lock ${monthName(through)}`

/** The sheet's button: "Lock November for 2 companies". */
export const lockManyLabel = (through: string, n: number): string =>
  `${lockMonthLabel(through)} for ${plural(n, 'company', 'companies')}`

/** True when some company's lock starts before the month ("Locks October–November 2026"). */
const spans = (span: { from: string; through: string }) =>
  span.from.slice(0, 7) !== span.through.slice(0, 7)

/** The sheet's title: "Lock November 2026?" (each company locks through it, whatever its span). */
export const lockManyTitle = (label: string): string => `Lock ${label}?`

/**
 * "Nothing dated in November 2026 can be recorded in these companies after this. …", or when
 * any company's lock starts before the month, "Nothing dated up to 30 Nov 2026 …" (the single
 * Lock sheet's words for a span).
 */
export const lockManyLead = (span: { from: string; through: string }): string =>
  `Nothing dated ${spans(span) ? `up to ${dueDateText(span.through)}` : `in ${spanLabel(span)}`} can be recorded in these companies after this. Reports still work.`

/** The result's title. */
export const RESULT_TITLE = 'What happened'

/** Companies whose books have started (a lock means something for them). */
const started = (r: OverviewRow) => r.state !== 'not_started' && r.state !== 'sent'

/** Why the header's Lock is off: everything with books is locked, or nothing can be. */
export function headerWhyText(overview: CloseOverview, lockable: number): string | null {
  if (lockable > 0 || !overview.through || overview.rows.length === 0) return null
  const withBooks = overview.rows.filter(started)
  if (withBooks.length > 0 && withBooks.every((r) => coversMonth(r, overview.through))) {
    const who =
      withBooks.length === overview.rows.length ? 'Every company' : 'Every company with books'
    return `${who} is locked through ${dueDateText(overview.through)}.`
  }
  return OVERVIEW_COPY.noneToLock
}

/**
 * Cards by what needs doing: open items, ready (or still checking), can't lock now, locked,
 * then not started; the server's order (by name) within each.
 */
export function cardRank(row: OverviewRow, overview: CloseOverview, open: number | undefined) {
  if (row.next) return open !== undefined && open > 0 ? 0 : 1
  if (!started(row)) return 4
  if (coversMonth(row, overview.through)) return 3
  return 2
}

/** The reason's hint: who it's for. */
export const reasonForText = (names: readonly string[]): string =>
  names.length === 1
    ? `Saved with ${names[0]}'s lock, which has open items.`
    : `Saved with the locks of the ${names.length} companies that have open items.`

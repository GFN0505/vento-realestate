import {
  addDays,
  type CompanyLock,
  dueDateText,
  firstBooksDay,
  type LockEvent,
  lagosTodayIso,
  lockArchivedMessage,
  lockCatchingUpMessage,
  lockCatchUpStoppedMessage,
  lockedByText,
  lockedThroughText,
  lockNotStartedMessage,
  lockOpeningsSentMessage,
  type MonthSpan,
  monthLabel,
  monthName,
  monthNotEndedMessage,
  monthsText,
  reopenTarget,
  spanLabel,
  type WaitingJournal,
} from '@vento/shared'

// Month locking's words (Finance slice 6 plan §7). The checklist's own titles and details come
// from the API (`close-words.ts` in shared); these are the page's and the sheets'.

export const CLOSE_COPY = {
  title: 'Month locking',
  loadError: "Month locking couldn't load.",
  checklistError: "The checklist couldn't load.",
  checklist: 'Checklist',
  history: 'Locked months',
  noHistory: 'No months locked yet.',
  reopen: 'Reopen',
  lockThrough: 'Lock through',
  late: 'Deliveries posted after their month',
  waiting: 'Journals waiting for approval',
  waitingBills: 'Bills waiting for approval',
  waitingBoth: 'Waiting for approval',
  seeRequest: 'See the request',
  stops: 'Stops',
  stillAllowed: 'Still allowed',
  stillAllowedValue: 'Viewing, reports and exports',
  reopening: 'Reopening',
  reopeningValue: 'Needs approval, and is logged',
  reasonHint: 'The approver and the history see this.',
  reopenFrom: 'Reopen from',
  reopenReason: 'Reason',
  reopenReasonHint: 'Why they need to reopen',
  sendForApproval: 'Send for approval',
  reopenWaitingFallback: 'Reopening is waiting for approval.',
  noReopenLeft: "Nothing is locked, so there's nothing to reopen.",
  reasonShort: 'Say why in at least 3 characters',
  loadFirst: 'Load the checklist before locking.',
  offline: "You're offline. Lock once you're back online.",
  offlineReopen: "You're offline. Send it once you're back online.",
  changed: 'Changed',
  reasonToLock: 'Reason to lock',
  seen: 'What the checklist showed',
} as const

const items = (n: number) => `${n} open ${n === 1 ? 'item' : 'items'}`

/** "1–30 Nov 2026", "1 Oct – 30 Nov 2026", "1 Dec 2026 – 31 Jan 2027". */
export function daysText(span: { from: string; through: string }): string {
  const [fy, fm] = span.from.split('-')
  const [ty, tm] = span.through.split('-')
  const a = dueDateText(span.from)
  const b = dueDateText(span.through)
  if (fy === ty && fm === tm) return `${Number(span.from.slice(8))}–${b}`
  if (fy === ty) return `${a.slice(0, -5)} – ${b}`
  return `${a} – ${b}`
}

/**
 * Under the title: "Locked through 31 Oct 2026 · locked 4 Nov 2026 by Aisha Bello", or "Nothing
 * locked yet. The books start on 1 Dec 2026." Nothing before the books start.
 */
export function statusLine(c: CompanyLock): string | null {
  if (!c.ledgerStartOn || c.state === 'not_started' || c.state === 'sent') return null
  if (!c.lockedThrough) {
    return `Nothing locked yet. The books start on ${dueDateText(firstBooksDay(c.ledgerStartOn))}.`
  }
  const last = c.history[0]
  const head = lockedThroughText(c.lockedThrough)
  if (last?.kind !== 'locked' || last.through !== c.lockedThrough) return head
  return `${head} · locked ${dueDateText(lagosDayOf(last.at))} by ${last.by}`
}

/** "6 of 8 done", beside the month. */
export const doneText = (done: number, total: number): string => `${done} of ${total} done`

/** "Lock November". */
export function lockLabel(span: { from: string; through: string }): string {
  if (span.from.slice(0, 7) === span.through.slice(0, 7)) return `Lock ${monthName(span.through)}`
  const label = spanLabel(span)
  // "Lock October–November"; across a year end both years stay.
  return `Lock ${span.from.slice(0, 4) === span.through.slice(0, 4) ? label.slice(0, -5) : label}`
}

/** The Lagos day of a moment: a lock at 23:30 UTC on 30 Nov was made on 1 Dec in Lagos. */
export const lagosDayOf = (at: string): string => lagosTodayIso(new Date(at))

/** Picking a later month on the card: "Locks October–November 2026". */
export const locksSpanText = (span: MonthSpan): string => `Locks ${span.label}`

/** Why the card's Lock is off, in the lock's own words. */
export function blockText(c: CompanyLock, through: string | null): string | null {
  const start = c.ledgerStartOn ? firstBooksDay(c.ledgerStartOn) : null
  switch (c.blocked) {
    case null:
      return c.canLock
        ? null
        : `You can't lock months for ${c.companyName}: your Accounting access is view only.`
    case 'archived':
      return lockArchivedMessage(c.companyName)
    case 'not_started':
      return lockNotStartedMessage(c.companyName)
    case 'sent':
      return lockOpeningsSentMessage(c.companyName)
    case 'posting':
      return start ? lockCatchingUpMessage(c.companyName, start) : null
    case 'stopped':
      return start ? lockCatchUpStoppedMessage(c.companyName, start) : null
    case 'reopen_waiting':
      return c.reopenWaiting
        ? `${reopeningText(c.reopenWaiting.from)} is waiting for approval.`
        : CLOSE_COPY.reopenWaitingFallback
    case 'nothing_ended':
      return through ? monthNotEndedMessage(through) : null
  }
}

/** The lock sheet's title: "Lock November 2026 for Victoria Gardens Dev. Ltd?". */
export const lockTitle = (span: MonthSpan, company: string): string =>
  `Lock ${span.label} for ${company}?`

/** "Nothing dated 1–30 Nov 2026 can be recorded after this. Reports still work." */
export const lockLead = (span: MonthSpan): string =>
  `Nothing dated ${daysText(span)} can be recorded after this. Reports still work.`

/** "Deliveries saved for November 2026 post on 1 Dec 2026, with a note." */
export const lockDeliveriesText = (span: MonthSpan): string =>
  `Deliveries saved for ${monthsText(span)} post on ${dueDateText(addDays(span.through, 1))}, with a note.`

/** "2 items are still open." */
export const stillOpenText = (n: number): string =>
  `${n} ${n === 1 ? 'item is' : 'items are'} still open.`

/** "Reason to lock with 2 open items". */
export const lockReasonLabel = (n: number): string => `Reason to lock with ${items(n)}`

/** What a reopen from `from` does: "October and November 2026 reopen. …". */
export function reopenSpanText(from: string, lockedThrough: string): string {
  const span = { from, through: lockedThrough }
  const one = from.slice(0, 7) === lockedThrough.slice(0, 7)
  return one
    ? `${monthsText(span)} reopens. Anything dated in it can be recorded again until it's locked again. Reports already sent may change.`
    : `${monthsText(span)} reopen. Anything dated in them can be recorded again until they're locked again. Reports already sent may change.`
}

/** The lock after the reopen: "Locked through 30 Sep 2026", or "Nothing locked". */
export function afterReopenText(from: string, startOn: string | null): string {
  const target = reopenTarget(from, startOn)
  return target ? lockedThroughText(target) : 'Nothing locked'
}

/** "Reopening from October 2026" (the waiting banner's subject). */
export const reopeningText = (from: string): string => `Reopening from ${monthLabel(from)}`

/** Why Reopen can't be asked now (a link straight to the sheet). */
export function reopenBlockText(c: CompanyLock): string {
  if (!c.lockedThrough) return CLOSE_COPY.noReopenLeft
  if (c.reopenWaiting)
    return `${reopeningText(c.reopenWaiting.from)} is already waiting for approval.`
  if (c.blocked === 'archived') return lockArchivedMessage(c.companyName)
  return `Only owners, admins and finance staff can reopen months for ${c.companyName}.`
}

/** One event in the history: its months, then who and when. */
export function eventText(e: LockEvent): { months: string; line: string } {
  const day = lagosDayOf(e.at)
  if (e.kind === 'locked')
    return { months: e.span.label, line: lockedByText(day, e.by, e.openCount) }
  const by = e.noApprover
    ? `${e.by} as the only owner`
    : e.approvedBy
      ? `approved by ${e.approvedBy}`
      : e.by
  return { months: e.span.label, line: `Reopened ${dueDateText(day)}, ${by}` }
}

/** A bill, or (Finance slice 9) a bill payment's reversal: a bills row, not a journal. */
export const isBillRow = (w: { kind: WaitingJournal['kind'] }): boolean =>
  w.kind === 'bill' || w.kind === 'payment_reversal'

/**
 * (Finance slice 10, decision 0086) A WHT remittance's reversal: neither a journal nor a bill, so
 * it has its own row. Beyond the rows shown, the server counts it with the journals.
 */
export const isRemittanceRow = (w: { kind: WaitingJournal['kind'] }): boolean =>
  w.kind === 'remittance_reversal'

/** "· paid 15 Jan. It posts on the day it’s approved, so if that’s after the lock, …" */
export const waitingRemittanceTail = (paidOn: string): string =>
  `· paid ${dayMonthOf(paidOn)}. It posts on the day it’s approved, so if that’s after the lock, its request expires; ask again next month.`

const dayMonthOf = (day: string) => dueDateText(day).replace(/ \d{4}$/, '')

/** The waiting section's heading: journals, bills (Finance slice 8) or both, rows beyond too. */
export function waitingHeading(list: {
  waiting: readonly { kind: WaitingJournal['kind'] }[]
  waitingMore: number
  waitingMoreBills: number
}): string {
  const bills = list.waiting.filter(isBillRow).length + list.waitingMoreBills
  const remittances = list.waiting.filter(isRemittanceRow).length
  const all = list.waiting.length + list.waitingMore
  if (bills === 0 && remittances === 0) return CLOSE_COPY.waiting
  return bills === all ? CLOSE_COPY.waitingBills : CLOSE_COPY.waitingBoth
}

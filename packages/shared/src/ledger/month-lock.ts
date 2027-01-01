import { z } from 'zod'
import { MONTHS } from '../common/nigeria'
import { id, isoDate } from '../common/schemas'
import { addDays } from '../projects/days'
import { PERIOD_LOCK_KINDS } from './enums'
import { approvalNote } from './manual'
import { monthEndOf, monthStartOf } from './periods'
import { booksViewState, signedTotal } from './views'

// Month locking (Finance slice 6 plan §2, §4; decisions 0063, 0075 and 0076). One lock date per
// company, always a month-end after the books' start; locking a later month locks every unlocked
// month before it, as one span. Pure string work on ISO days, so screens can use the helpers.

/** At most this many ended months are offered to lock at once. */
export const MAX_LOCKABLE_MONTHS = 24

/** "November 2026". */
export function monthLabel(day: string): string {
  return `${MONTHS[Number(day.slice(5, 7)) - 1] ?? day.slice(5, 7)} ${day.slice(0, 4)}`
}

/** "November" (the month alone). */
export const monthName = (day: string): string =>
  MONTHS[Number(day.slice(5, 7)) - 1] ?? day.slice(5, 7)

/** True for the first day of its month. */
export const isMonthStart = (day: string): boolean => day.slice(8, 10) === '01'

export type MonthSpan = { from: string; through: string; label: string }

/** "November 2026", "October–November 2026", "December 2026–January 2027". */
export function spanLabel(span: { from: string; through: string }): string {
  const a = monthStartOf(span.from)
  const b = monthStartOf(span.through)
  if (a === b) return monthLabel(a)
  if (a.slice(0, 4) === b.slice(0, 4)) return `${monthName(a)}–${monthLabel(b)}`
  return `${monthLabel(a)}–${monthLabel(b)}`
}

/** "October 2026", "October and November 2026", else the span label (reopen notices). */
export function monthsText(span: { from: string; through: string }): string {
  const a = monthStartOf(span.from)
  const b = monthStartOf(span.through)
  if (a === b) return monthLabel(a)
  const second = monthStartOf(addDays(monthEndOf(a), 1))
  if (second === b && a.slice(0, 4) === b.slice(0, 4)) {
    return `${monthName(a)} and ${monthLabel(b)}`
  }
  return spanLabel(span)
}

/** The last day already closed: the lock, else the start (null with neither). */
function closedThrough(ledgerStartOn: string | null, lockedThrough: string | null): string | null {
  if (lockedThrough && (!ledgerStartOn || lockedThrough > ledgerStartOn)) return lockedThrough
  return ledgerStartOn
}

/**
 * The days a lock through `through` covers: from the day after the current lock (or the start)
 * to `through`. "Lock November" with October locked is 1–30 Nov; with September locked,
 * October–November.
 */
export function spanOf(
  previousThrough: string | null,
  startOn: string | null,
  through: string,
): MonthSpan {
  const after = closedThrough(startOn, previousThrough)
  const from = after ? addDays(after, 1) : monthStartOf(through)
  const span = { from: from > through ? monthStartOf(through) : from, through }
  return { ...span, label: spanLabel(span) }
}

/**
 * The month-ends a company can lock through on `today` (a Lagos day): after the start and the
 * current lock, for months that have ended. Oldest first, so [0] is the default; at most 24.
 */
export function lockableThrough(
  today: string,
  ledgerStartOn: string | null,
  lockedThrough: string | null,
): string[] {
  const after = closedThrough(ledgerStartOn, lockedThrough)
  if (!after) return []
  const out: string[] = []
  let m = monthEndOf(addDays(after, 1))
  while (m < monthStartOf(today) && out.length < MAX_LOCKABLE_MONTHS) {
    out.push(m)
    m = monthEndOf(addDays(m, 1))
  }
  return out
}

/** The day the next month can be locked: the day after its month-end ("1 Jan 2027"). */
export function firstLockableOn(
  ledgerStartOn: string | null,
  lockedThrough: string | null,
): string | null {
  const after = closedThrough(ledgerStartOn, lockedThrough)
  return after ? addDays(monthEndOf(addDays(after, 1)), 1) : null
}

/** Reopening from `from` (a month's first day): the month-end before it, or null at the start. */
export function reopenTarget(from: string, startOn: string | null): string | null {
  const before = addDays(from, -1)
  return startOn && before <= startOn ? null : before
}

/**
 * The months a reopen can start from, latest first: each locked month after the start. Reopening
 * from one reopens every later month with it.
 */
export function reopenableFrom(
  ledgerStartOn: string | null,
  lockedThrough: string | null,
): { from: string; label: string }[] {
  if (!lockedThrough) return []
  const out: { from: string; label: string }[] = []
  let from = monthStartOf(lockedThrough)
  while ((!ledgerStartOn || from > ledgerStartOn) && out.length < MAX_LOCKABLE_MONTHS) {
    out.push({ from, label: monthLabel(from) })
    from = monthStartOf(addDays(from, -1))
  }
  return out
}

// --- Schemas (plan §4) -----------------------------------------------------------------------

const count = z.number().int().min(0)
const at = z.iso.datetime({ offset: true })
const reason = z
  .string()
  .trim()
  .min(3, { message: 'Say why in at least 3 characters' })
  .max(500, { message: 'Keep the reason under 500 characters' })
const seenOpen = z.number().int().min(0).max(100)

export const periodLockKind = z.enum(PERIOD_LOCK_KINDS)
export const monthSpan = z.object({ from: isoDate, through: isoDate, label: z.string() })

export const CLOSE_CHECK_KEYS = [
  'aml_holds',
  'suspense',
  'buyer_money',
  'refunds_payable',
  'goods_not_billed',
  'construction_cost',
  'opening_equity',
  'between_companies',
  // Finance slice 7 (decision 0078): appended, so the keys stored in lock snapshots keep their
  // meaning; the registry lists it in the spec's order (after suspense).
  'revaluation',
  // Finance slice 8 (plan §5): 2100 against open bills, and goods received 60 days or more ago
  // with no bill. Appended for the same reason; the registry places them in the spec's order.
  'trade_payables',
  'goods_unbilled',
  // Finance slice 10 (plan §5): the month's WHT ready to remit (spec item 6) and 2310/2315
  // against payments and remittances per vendor (item 8). Appended, as above.
  'wht_to_remit',
  'wht_payable',
  // Finance slice 13 (plan §2 rule 11): Unmatched money in still open (spec item 2) and Paystack
  // clearing against unsettled payments (item 3). Appended, as above.
  'unmatched_open',
  'paystack_clearing',
  // Finance slice 14 (plan §2 rule 14): each bank account agrees with its last statement (spec
  // item 4). Appended, as above.
  'bank_statements',
] as const
export type CloseCheckKey = (typeof CLOSE_CHECK_KEYS)[number]
export const closeCheckKey = z.enum(CLOSE_CHECK_KEYS)

export const CLOSE_CHECK_STATES = ['done', 'open', 'unchecked'] as const
export type CloseCheckState = (typeof CLOSE_CHECK_STATES)[number]
export const closeCheckState = z.enum(CLOSE_CHECK_STATES)

export const checkLink = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('held_receipts'), entityId: id }),
  z.object({
    kind: z.literal('account_ledger'),
    entityId: id,
    accountId: id,
    /** For the link's words: "Open 2200 ledger". */
    accountCode: z.string(),
    accountName: z.string(),
    from: isoDate,
    to: isoDate,
  }),
  z.object({ kind: z.literal('between_companies'), entityId: id, asAt: isoDate }),
  z.object({ kind: z.literal('opening_balances'), entityId: id }),
  /** The revaluation run page for the company and month-end (Finance slice 7). */
  z.object({ kind: z.literal('revaluation'), entityId: id, on: isoDate }),
  /** Finance → Bills for the company, on To pay (Finance slice 8: trade payables). */
  z.object({ kind: z.literal('bills'), entityId: id }),
  /** One purchase order (Finance slice 8: goods over 60 days with no bill, all on one PO). */
  z.object({ kind: z.literal('purchase_order'), purchaseOrderId: id, reference: z.string() }),
  /** Finance → Taxes for the company and month (Finance slice 10: WHT to remit). */
  z.object({ kind: z.literal('taxes'), entityId: id, month: z.string().regex(/^\d{4}-\d{2}$/) }),
  /** Finance → Unmatched money in for the company (Finance slice 13). */
  z.object({ kind: z.literal('unmatched'), entityId: id }),
  /** Settings → Integrations, the company's Paystack settlements panel (Finance slice 13). */
  z.object({ kind: z.literal('paystack_settlements'), entityId: id }),
  /** A bank statement's matching page (Finance slice 14). */
  z.object({ kind: z.literal('bank_statement'), statementId: id }),
])
export type CheckLink = z.infer<typeof checkLink>

export const closeCheck = z.object({
  key: closeCheckKey,
  state: closeCheckState,
  title: z.string(),
  detail: z.string(),
  count: z.number().int().nullable(),
  amount: signedTotal.nullable(),
  /**
   * Up to five rows; a row naming a sale (SUB-0001) carries the sale's id, otherwise null. A
   * delivery's row (goods over 60 days with no bill) carries its purchase order's id.
   */
  rows: z
    .array(
      z.object({
        label: z.string(),
        amount: signedTotal,
        /** Another currency's amount (Unmatched money in's foreign money); naira when absent. */
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        subscriptionId: id.nullable(),
        purchaseOrderId: id.nullable().optional(),
      }),
    )
    .max(5),
  more: count,
  link: checkLink.nullable(),
})
export type CloseCheck = z.infer<typeof closeCheck>

export const lateDelivery = z.object({
  reference: z.string(),
  receivedOn: isoDate,
  postedOn: isoDate,
  entryId: id,
  amount: signedTotal,
})
export type LateDelivery = z.infer<typeof lateDelivery>

export const waitingJournal = z.object({
  /**
   * `bill`: a vendor bill waiting for approval with its bill date in the span (slice 8).
   * `payment_reversal`: a bill payment's reversal waiting while today is in the span (slice 9,
   * decision 0084); `on` is the payment's paid-on day.
   * `remittance_reversal`: a WHT remittance's reversal waiting while today is in the span (slice
   * 10, decision 0086); `on` is the remittance's paid-on day. Neither a journal nor a bill.
   */
  kind: z.enum(['post', 'reverse', 'bill', 'payment_reversal', 'remittance_reversal']),
  on: isoDate,
  description: z.string(),
  requestId: id,
  draftId: id.nullable(),
  entryId: id.nullable(),
  /** The bill, for `bill` (Finance slice 8) and `payment_reversal`; absent otherwise. */
  billId: id.nullable().optional(),
  /** The bill's number ("BILL-0004"), for `bill` and `payment_reversal`; absent otherwise. */
  billNumber: z.string().nullable().optional(),
})
export type WaitingJournal = z.infer<typeof waitingJournal>

export const closeChecklist = z.object({
  entityId: id,
  companyName: z.string(),
  span: monthSpan,
  items: z.array(closeCheck),
  done: count,
  total: count,
  open: count,
  late: z.object({ count, amount: signedTotal, rows: z.array(lateDelivery).max(20) }),
  waiting: z.array(waitingJournal).max(20),
  waitingMore: count,
  /**
   * Of `waitingMore`, how many are bills or payment reversals (Finance slice 8, 9): the journals
   * sentence counts the rest.
   */
  waitingMoreBills: count,
})
export type CloseChecklist = z.infer<typeof closeChecklist>

/** What a lock saw of one checklist item: never names, sale numbers or memos (decision 0076). */
export const seenCheck = z.object({
  key: closeCheckKey,
  state: closeCheckState,
  count: z.number().int().nullable(),
  amount: signedTotal.nullable(),
})
export type SeenCheck = z.infer<typeof seenCheck>

export const lockEvent = z.object({
  id,
  kind: periodLockKind,
  span: monthSpan,
  /** The lock date after the event (null = nothing locked). */
  through: isoDate.nullable(),
  by: z.string(),
  at,
  reason: z.string().nullable(),
  openCount: count,
  seen: z.array(seenCheck),
  approvedBy: z.string().nullable(),
  noApprover: z.boolean(),
})
export type LockEvent = z.infer<typeof lockEvent>

/** Why a company can't be locked now (the month card's reason). */
export const LOCK_BLOCKS = [
  'not_started',
  'sent',
  'posting',
  'stopped',
  'nothing_ended',
  'reopen_waiting',
  'archived',
] as const
export type LockBlock = (typeof LOCK_BLOCKS)[number]
export const lockBlock = z.enum(LOCK_BLOCKS)

export const companyLock = z.object({
  entityId: id,
  companyName: z.string(),
  state: booksViewState,
  ledgerStartOn: isoDate.nullable(),
  lockedThrough: isoDate.nullable(),
  /** Month-ends, oldest first; [0] is the default. */
  lockable: z.array(isoDate),
  blocked: lockBlock.nullable(),
  /** "You can lock it from 1 Jan 2027". */
  firstLockableOn: isoDate.nullable(),
  /** Latest first. */
  reopenable: z.array(z.object({ from: isoDate, label: z.string() })),
  reopenWaiting: z.object({ requestId: id, from: isoDate, by: z.string() }).nullable(),
  history: z.array(lockEvent).max(24),
  canLock: z.boolean(),
  canReopen: z.boolean(),
})
export type CompanyLock = z.infer<typeof companyLock>

export const overviewRow = companyLock
  .pick({
    entityId: true,
    companyName: true,
    state: true,
    lockedThrough: true,
    blocked: true,
    reopenWaiting: true,
  })
  .extend({ next: monthSpan.nullable() })
export type OverviewRow = z.infer<typeof overviewRow>

export const closeOverview = z.object({
  /** The latest ended month-end. */
  through: isoDate.nullable(),
  label: z.string().nullable(),
  rows: z.array(overviewRow),
})
export type CloseOverview = z.infer<typeof closeOverview>

// Month-ends and month starts are checked by the service (BAD_REQUEST `not_month_end`,
// `not_month_start`), so the refusal carries its reason; `isMonthEnd` and `isMonthStart` let the
// web check first.
const monthEndDay = isoDate

export const closeCompanyInput = z.strictObject({ entityId: id })
export const closeChecklistInput = z.strictObject({ entityId: id, through: monthEndDay })

/**
 * The open (or unchecked) items the person saw, by key and amount: a lock is refused when an item
 * is open now that wasn't seen, or an open amount changed since (plan §5 "Lock", tightening
 * `open > seenOpen`). Defaults to none seen.
 */
export const seenOpenItems = z
  .array(z.strictObject({ key: closeCheckKey, amount: signedTotal.nullable() }))
  .max(CLOSE_CHECK_KEYS.length)
  .default([])

export const lockInput = z.strictObject({
  entityId: id,
  through: monthEndDay,
  seenLockedThrough: isoDate.nullable(),
  seenOpen,
  seenItems: seenOpenItems,
  reason: reason.optional(),
})
export type LockInput = z.input<typeof lockInput>

export const lockResult = z.object({ company: companyLock, notice: z.string() })
export type LockResult = z.infer<typeof lockResult>

export const lockManyInput = z.strictObject({
  through: monthEndDay,
  reason: reason.optional(),
  companies: z
    .array(
      z.strictObject({
        entityId: id,
        seenLockedThrough: isoDate.nullable(),
        seenOpen,
        seenItems: seenOpenItems,
      }),
    )
    .min(1)
    .max(50),
})
export type LockManyInput = z.input<typeof lockManyInput>

export const lockManyResult = z.object({
  results: z.array(
    z.object({
      entityId: id,
      companyName: z.string(),
      outcome: z.enum(['locked', 'already', 'skipped']),
      message: z.string().nullable(),
    }),
  ),
  notice: z.string(),
})
export type LockManyResult = z.infer<typeof lockManyResult>

export const reopenInput = z.strictObject({
  entityId: id,
  from: isoDate,
  seenLockedThrough: isoDate,
  reason,
  note: approvalNote.optional(),
})
export type ReopenInput = z.input<typeof reopenInput>

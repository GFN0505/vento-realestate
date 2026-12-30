import { Decimal } from '../common/decimal'
import { monthEndOf, monthStartOf } from '../ledger/periods'
import { addDays, daysBetween } from '../projects/days'

// WHT periods and due dates (Finance slice 10 plan §2, §4; decision 0085). A period is a company,
// an authority and the calendar month of the payments' paid-on day. The due day is data (the
// `wht.remittance_day_*` rule in force on the first day of the next month), always passed in:
// no day of the month is written here. Pure string work on ISO days, so screens can use it.

/** The days before a due date a period reads *Due soon* (a product rule, as Home's bills). */
export const WHT_DUE_SOON_DAYS = 7

/** The states a period shows (§2 Lifecycle). */
export const WHT_DUE_STATES = ['due', 'due_soon', 'overdue', 'remitted', 'remitted_late'] as const
export type WhtDueState = (typeof WHT_DUE_STATES)[number]

/** "2026-12-20" → "2026-12-01": the period a payment belongs to. */
export const periodOf = (paidOn: string): string => monthStartOf(paidOn)

/** "2026-12" → "2026-12-01". */
export const monthStart = (month: string): string => `${month}-01`

/** "2026-12-01" → "2026-12". */
export const monthKeyOf = (day: string): string => day.slice(0, 7)

/** The first day of the month after `day`'s: "2026-12-20" → "2027-01-01". */
export const nextMonthStart = (day: string): string => addDays(monthEndOf(day), 1)

/**
 * The due date of the period starting `periodMonth`: day `day` of the next month, or that month's
 * last day when it is shorter ("2027-02" at 30 → 28 Feb 2027). `day` is the rule's value, 1–31.
 */
export function dueOn(periodMonth: string, day: number): string {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error('taxes: a due day is a day of the month, 1 to 31')
  }
  const first = nextMonthStart(periodMonth)
  const candidate = addDays(first, day - 1)
  // Past the month's end: its last day, never the next month.
  return monthStartOf(candidate) === first ? candidate : monthEndOf(first)
}

export type DueState = {
  state: WhtDueState
  /** Days until due (due, due soon), days overdue, or days late when remitted late; else null. */
  days: number | null
}

/**
 * Where a period stands on `today`. Anything left to remit is due, due soon (within
 * WHT_DUE_SOON_DAYS, the due day included) or overdue (the day after the due day). Nothing left
 * is remitted, or remitted late when the last remittance was after the due day (on it isn't).
 * With no due date (no rule), anything left reads *due* with no days.
 */
export function dueState(
  due: string | null,
  today: string,
  left: string,
  lastRemittedOn: string | null,
): DueState {
  if (new Decimal(left).gt(0)) {
    if (!due) return { state: 'due', days: null }
    const until = daysBetween(today, due)
    if (until < 0) return { state: 'overdue', days: -until }
    return { state: until <= WHT_DUE_SOON_DAYS ? 'due_soon' : 'due', days: until }
  }
  if (due && lastRemittedOn && lastRemittedOn > due) {
    return { state: 'remitted_late', days: daysBetween(due, lastRemittedOn) }
  }
  return { state: 'remitted', days: null }
}

import { addDays, type Currency, Decimal, dueDateText, formatAmount } from '@vento/shared'
import { formatDate } from '@/lib/format'

// How tools hand figures to the model (spec "How it works" 8): money already formatted with the
// decimal helpers, so the model never adds, rounds or converts; dates as "25 Nov 2026" in Lagos.

/** "₦186,400,000" from a decimal string (sums may pass numeric(14,2); no float, no limit). */
export function money(amount: string, currency: Currency = 'NGN'): string {
  return formatAmount(amount, currency)
}

/** "≈₦186,400,000" when a foreign sale is in the naira figure (each at its own fixed rate). */
export function nairaFigure(amountNgn: string, approximate: boolean): string {
  return `${approximate ? '≈' : ''}${money(amountNgn)}`
}

/** "₦12,000,000 and £40,000" from per-currency lines (already NGN first). */
export function perCurrency(lines: readonly { currency: Currency; amount: string }[]): string[] {
  return lines.map((l) => money(l.amount, l.currency))
}

/** "2026-11-25" → "25 Nov 2026"; null stays null. */
export function day(isoDay: string | null): string | null {
  return isoDay ? dueDateText(isoDay) : null
}

/** A timestamp's Lagos day, "25 Nov 2026". */
export function dayOf(date: Date): string {
  return formatDate(date)
}

/** "46.00" → "46%", "12.50" → "12.5%". */
export function percent(value: string | null): string | null {
  if (value === null) return null
  return `${new Decimal(value).toDecimalPlaces(1).toString()}%`
}

/** "Based on 14 sales you have access to." (spec UI copy), singular for one. */
export function basisLine(n: number, one: string, many: string, where = ''): string | null {
  // Nothing to base a figure on: no basis line (the answer says there are none).
  if (n === 0) return null
  const scope = where ? ` in ${where}` : ''
  return `Based on ${countOf(n, one, many)}${scope} you have access to.`
}

/** "1 sale", "3 sales". */
export function countOf(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "6 events on SUB-0098 this month": a history part's basis, null when nothing is in the period. */
export function eventsBasis(n: number, one: string, many: string, record: string, period: string) {
  if (n === 0) return null
  const when = period === 'whole history' ? '' : ` ${period.replace(/^(\d)/, 'from $1')}`
  return `Based on ${countOf(n, one, many)} on ${record}${when}.`
}

/**
 * The basis for a history: every event when all are shown, else "Based on the latest 20 of 54
 * events on SUB-0044." so the line never claims more than the answer saw.
 */
export function historyBasis(shown: number, more: number, record: string, period: string) {
  if (more <= 0) return eventsBasis(shown, 'event', 'events', record, period)
  const when = period === 'whole history' ? '' : ` ${period.replace(/^(\d)/, 'from $1')}`
  return `Based on the latest ${shown} of ${shown + more} events on ${record}${when}.`
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar day as `YYYY-MM-DD` (no "2026-02-30"). */
function isDay(s: string): boolean {
  if (!ISO_DAY.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export const BAD_PERIOD = {
  error: 'from and to must be YYYY-MM-DD, from on or before to.',
} as const

/** A history part's `from` and `to` ("" = open), or null when either is malformed or reversed. */
export function periodOf(from: string, to: string): { from?: string; to?: string } | null {
  if ((from && !isDay(from)) || (to && !isDay(to))) return null
  if (from && to && from > to) return null
  return { ...(from && { from }), ...(to && { to }) }
}

/** The Monday of `today`'s week (Lagos days carry no time, so UTC arithmetic is exact). */
function mondayOf(today: string): string {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
  return addDays(today, -((dow + 6) % 7))
}

/**
 * The period in words: "whole history", "this month" (the 1st to today), "this week" (Monday to
 * today), "today", or "1 Dec 2026 to 25 Dec 2026" ("since …", "up to …" when one end is open).
 */
export function periodWords(p: { from?: string; to?: string }, today: string): string {
  const { from, to } = p
  if (!from && !to) return 'whole history'
  if (from && to === today) {
    if (from === today) return 'today'
    if (from === `${today.slice(0, 7)}-01`) return 'this month'
    if (from === mondayOf(today)) return 'this week'
  }
  if (from && to) return `${dueDateText(from)} to ${dueDateText(to)}`
  return from ? `since ${dueDateText(from)}` : `up to ${dueDateText(to ?? '')}`
}

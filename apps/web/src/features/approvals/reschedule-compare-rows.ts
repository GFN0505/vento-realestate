import { displayAmountNgn, RESCHEDULE_WORDS, type RescheduleRequestView } from '@vento/shared'
import type { ScheduleTableRow } from '@/features/payments/schedule-table'

// The approval's *Now* and *New* rows (Sales slice 8 plan §6), in the live plan card's table.

/** The paid part kept in a new schedule reads "part · paid", as on the sheet. */
const PAID_PART = `${RESCHEDULE_WORDS.card.part} · paid`

/**
 * "≈ ₦4,268,880" under a foreign row; undefined for naira. The rate is said once under the
 * tables (`compareRateLine`), as on the sheet: repeated per row it squeezed the amount out.
 */
function approxOf(amountNgn: string | null, v: RescheduleRequestView): string | undefined {
  if (v.currency === 'NGN' || !amountNgn || !v.rate) return undefined
  return RESCHEDULE_WORDS.approx(amountNgn)
}

/** "at ₦1,960/£, CBN": the rate every "≈ ₦" uses, said once; null for naira. */
export function compareRateLine(v: Pick<RescheduleRequestView, 'currency' | 'rate'>) {
  if (v.currency === 'NGN' || !v.rate) return null
  return RESCHEDULE_WORDS.atRate(v.rate.rate, v.currency, v.rate.source)
}

/** *Now*: the live rows as the request froze them, with their status. */
export function nowRows(v: RescheduleRequestView): ScheduleTableRow[] {
  const rate = v.rate?.rate ?? null
  return v.now.map((r, i) => ({
    key: `now-${i}`,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    currency: v.currency,
    amountNgn: null,
    approx: rate ? approxOf(displayAmountNgn(r.amount, rate), v) : undefined,
    part: r.part,
    status: r.status,
  }))
}

/**
 * *New*: the kept paid parts and the new rows, by due date (a kept part keeps its old date, which
 * can fall after the new ones); rows on one date keep the request's order. Display only.
 */
export function newRows(v: RescheduleRequestView): ScheduleTableRow[] {
  const rows = v.new.map((r, i) => ({
    key: `new-${i}`,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    currency: r.currency,
    amountNgn: null,
    approx: approxOf(r.amountNgn, v),
    part: r.part,
    partNote: r.part ? PAID_PART : undefined,
  }))
  // Array sort is stable.
  return rows.sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0))
}

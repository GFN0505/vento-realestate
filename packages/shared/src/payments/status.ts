import { Decimal } from '../common/decimal'
import { addDays, daysBetween } from '../projects/days'
import { DUE_WINDOW_DAYS, type InstalmentStatus, type OverdueBucket } from './catalog'

// A schedule row's status, worked out on read from the row, what was paid on it and Lagos today
// (decision 0042). The SQL twin is `instalmentStatusSql` (modules/payments/money-read.ts); a
// parity test keeps them equal.

export type StatusRow = { dueOn: string; amount: string; voided: boolean }

/**
 * void → paid (paid ≥ amount) → overdue (past its date, the day after it's due) → partially paid
 * (something paid) → due (within 7 days) → upcoming.
 */
export function instalmentStatus(row: StatusRow, paid: string, today: string): InstalmentStatus {
  if (row.voided) return 'void'
  const p = new Decimal(paid)
  if (p.gte(row.amount)) return 'paid'
  if (today > row.dueOn) return 'overdue'
  if (p.gt(0)) return 'partially_paid'
  if (addDays(today, DUE_WINDOW_DAYS) >= row.dueOn) return 'due'
  return 'upcoming'
}

/** Days past due (≥ 1 when overdue), and its bucket: 1–30, 31–60, 61–90, 90+. */
export function overdueBucket(
  oldestDueOn: string,
  today: string,
): {
  days: number
  bucket: OverdueBucket
} {
  const days = daysBetween(oldestDueOn, today)
  const bucket: OverdueBucket =
    days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+'
  return { days, bucket }
}

/** % paid, rounded down; 100 only when everything is paid (spec: 49.6% reads 49%). */
export function percentPaid(received: string, total: string): number {
  const t = new Decimal(total)
  if (t.lte(0)) return 0
  const r = new Decimal(received)
  if (r.gte(t)) return 100
  // A whole percentage below 100: the only number this file gives out, never an amount.
  return Decimal.min(99, r.div(t).times(100).floor()).toNumber()
}

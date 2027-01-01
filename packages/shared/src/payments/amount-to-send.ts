import { Decimal, toMoneyString } from '../common/decimal'
import { type AllocatableRow, allocationOrder } from './allocate'

// The one figure a buyer is told to send (plan §3 rule 4) and what a statement line naming the
// sale can be Exact against (Finance slice 14 plan §2 rule 5 (3), owner §13 Q3), from one rule so
// the documents and the matcher never disagree: everything due on or before the day (every
// overdue row plus that day's), else the balance left on the earliest unpaid row.

export type DueBy = {
  next: { amount: string; label: string } | null
  /** Every row due on or before the day, what's left on each, summed; null when none is due. */
  all: { amount: string; rows: number } | null
}

export function dueBy(rows: readonly AllocatableRow[], day: string): DueBy {
  const open = rows
    .filter((r) => !r.voided && new Decimal(r.amount).gt(r.paid))
    .sort(allocationOrder)
  const first = open[0]
  const due = open.filter((r) => r.dueOn <= day)
  const total = due.reduce((t, r) => t.plus(new Decimal(r.amount).minus(r.paid)), new Decimal(0))
  return {
    next: first
      ? {
          amount: toMoneyString(new Decimal(first.amount).minus(first.paid)),
          label: first.label.charAt(0).toLowerCase() + first.label.slice(1),
        }
      : null,
    all: due.length > 0 ? { amount: toMoneyString(total), rows: due.length } : null,
  }
}

/** "instalment 4", "all 3 due", or null when the amount fits neither. */
export function coversOf(due: DueBy, amount: string): string | null {
  if (due.next && new Decimal(due.next.amount).eq(amount)) return due.next.label
  if (due.all && new Decimal(due.all.amount).eq(amount)) return `all ${due.all.rows} due`
  return null
}

/** The amount to send on `day`: all that's due, else the next row's balance; null when paid up. */
export function amountToSend(rows: readonly AllocatableRow[], day: string): string | null {
  const d = dueBy(rows, day)
  return d.all?.amount ?? d.next?.amount ?? null
}

/**
 * What the amount to send is, for its label: "due now" when any row is due on or before the day
 * (so `amountToSend` is everything due), else the earliest unpaid row's due date.
 */
export function amountToSendLead(
  rows: readonly AllocatableRow[],
  day: string,
): { kind: 'due_now' } | { kind: 'next_due'; dueOn: string } {
  const open = rows
    .filter((r) => !r.voided && new Decimal(r.amount).gt(r.paid))
    .sort(allocationOrder)
  const first = open[0]
  if (!first || open.some((r) => r.dueOn <= day)) return { kind: 'due_now' }
  return { kind: 'next_due', dueOn: first.dueOn }
}

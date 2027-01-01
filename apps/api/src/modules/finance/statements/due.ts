import { type AllocatableRow, allocationOrder, Decimal, toMoneyString } from '@vento/shared'

// What a SUB-number line can be Exact against (Finance slice 14 plan §2 rule 5 (3), owner §13
// Q3): the balance left on the earliest unpaid row, or everything due on or before the line's
// day (every overdue row plus that day's). Any other amount is a Check, confirmed one by one with
// the allocation shown, so part-payments and overpayments never ride the one-click confirm.

export type Due = {
  next: { amount: string; label: string } | null
  /** Every row due on or before the day, what's left on each, summed; null when none is due. */
  all: { amount: string; rows: number } | null
}

export function dueOn(rows: readonly AllocatableRow[], day: string): Due {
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
export function coversOf(due: Due, amount: string): string | null {
  if (due.next && new Decimal(due.next.amount).eq(amount)) return due.next.label
  if (due.all && new Decimal(due.all.amount).eq(amount)) return `all ${due.all.rows} due`
  return null
}

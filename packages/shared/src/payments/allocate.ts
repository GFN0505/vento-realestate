import { Decimal, toMoneyString } from '../common/decimal'
import type { Currency } from '../common/schemas'
import type { ScheduleRowKind } from './catalog'
import { moneyText } from './words'

// Allocation, one rule (spec *Receipt*, question 8; plan §4): a receipt goes to the oldest due
// unpaid row first; on the same date the deposit, then charges, then instalments by number
// (position). What's left after every live row is paid is credit on the subscription. The same
// function gives the browser's preview and the server's rows, and the digest of both must agree
// when the receipt is recorded ("SUB-0142 changed while you were recording…").

export type AllocatableRow = {
  id: string
  kind: ScheduleRowKind
  position: number
  label: string
  dueOn: string
  amount: string
  /** Counted allocations on the row already (receipts not reversed, held cash included). */
  paid: string
  voided: boolean
}

export type AllocationLine = {
  scheduleRowId: string
  label: string
  dueOn: string
  amount: string
  /** What the row still needs after this receipt; "0.00" when it's now paid. */
  leftAfter: string
}

export type Allocation = { lines: AllocationLine[]; credit: string }

const KIND_RANK: Readonly<Record<ScheduleRowKind, number>> = {
  deposit: 0,
  charge: 1,
  instalment: 2,
}

/** Oldest due first; same date: deposit, charges, instalments; then schedule position. */
export function allocationOrder(a: AllocatableRow, b: AllocatableRow): number {
  if (a.dueOn !== b.dueOn) return a.dueOn < b.dueOn ? -1 : 1
  const rank = KIND_RANK[a.kind] - KIND_RANK[b.kind]
  return rank !== 0 ? rank : a.position - b.position
}

/** Splits `amount` over the live rows that still need money; the rest is credit. Exact. */
export function allocate(rows: readonly AllocatableRow[], amount: string): Allocation {
  let left = new Decimal(amount)
  const lines: AllocationLine[] = []
  for (const row of [...rows].filter((r) => !r.voided).sort(allocationOrder)) {
    if (left.lte(0)) break
    const owing = new Decimal(row.amount).minus(row.paid)
    if (owing.lte(0)) continue
    const take = Decimal.min(owing, left)
    left = left.minus(take)
    lines.push({
      scheduleRowId: row.id,
      label: row.label,
      dueOn: row.dueOn,
      amount: toMoneyString(take),
      leftAfter: toMoneyString(owing.minus(take)),
    })
  }
  return { lines, credit: toMoneyString(left) }
}

/**
 * What the person confirmed: each row and the amount it takes, then the credit. The server
 * recomputes under the subscription's lock and refuses a different digest.
 */
export function allocationDigest(a: Allocation): string {
  return [...a.lines.map((l) => `${l.scheduleRowId}:${l.amount}`), `credit:${a.credit}`].join('|')
}

/**
 * "₦3,000,000.00 received: ₦2,479,167.00 to Instalment 3 (paid), ₦520,833.00 to Instalment 4
 * (₦1,958,334.00 left)." and, with credit, "₦500,000.00 is more than the balance. It will be kept
 * as credit."
 */
export function allocationWords(
  amount: string,
  currency: Currency,
  a: Allocation,
): { applied: string; credit: string | null } {
  const parts = a.lines.map((l) => {
    const state = new Decimal(l.leftAfter).isZero()
      ? 'paid'
      : `${moneyText(l.leftAfter, currency)} left`
    return `${moneyText(l.amount, currency)} to ${l.label} (${state})`
  })
  const received = moneyText(amount, currency)
  const applied = parts.length
    ? `${received} received: ${parts.join(', ')}.`
    : `${received} received.`
  const credit = new Decimal(a.credit).gt(0)
    ? `${moneyText(a.credit, currency)} is more than the balance. It will be kept as credit.`
    : null
  return { applied, credit }
}

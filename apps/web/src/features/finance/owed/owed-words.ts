import {
  type Currency,
  Decimal,
  dueDateText,
  moneyText,
  type OwedList,
  type OwedRow,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDayMonth } from '@vento/ui/lib/format'
import { bucketBadge, plural, wholeNaira } from '@/features/sales/overdue/overdue-words'
import type { OwedSearch } from './owed-search'

/*
 * Buyers who owe's words (Finance spec *UI copy*, plan §6; ux-writing: facts, age, next step;
 * never shame). Money with its currency; headline figures in whole naira; "≈" when a foreign
 * sale is in a naira figure (each at its own fixed rate).
 */

export const OWED_COPY = {
  title: 'Buyers who owe',
  back: 'Finance',
  search: 'Search buyer, unit or SUB',
  empty: 'No buyer is late. Everyone who owes is paying on time.',
  emptyDueSoon: 'Nothing falls due in the next 7 days.',
  filteredEmpty: 'No buyers match these filters',
  filteredHint: 'Try another name or unit, or clear the filters to see everyone who owes.',
  clearFilters: 'Clear filters',
  loadError: 'Buyers who owe couldn’t load. Check your connection and try again.',
  sendReminder: 'Send reminder',
  noEmail: 'No email on file',
  dueThisWeek: 'Due this week',
} as const

type Totals = OwedList['totals']

const sum = (a: string, b: string) => new Decimal(a).plus(b).toFixed(2)

/**
 * "≈ ₦42,600,000 owed · ₦30,100,000 overdue · ₦12,500,000 due this week · 9 buyers late"; a part
 * that is nothing is left out, and the owed total only shows when both parts are in it.
 */
export function owedTotalsLine({ overdue, dueSoon }: Totals): string {
  const approx = (on: boolean) => (on ? '≈ ' : '')
  const late = overdue.buyers > 0 ? [`${plural(overdue.buyers, 'buyer')} late`] : []
  const hasOverdue = !new Decimal(overdue.amountNgnApprox).isZero()
  const hasSoon = !new Decimal(dueSoon.amountNgnApprox).isZero()
  const parts = [
    ...(hasOverdue
      ? [`${approx(overdue.approximate)}${wholeNaira(overdue.amountNgnApprox)} overdue`]
      : []),
    ...(hasSoon
      ? [`${approx(dueSoon.approximate)}${wholeNaira(dueSoon.amountNgnApprox)} due this week`]
      : []),
  ]
  // The split leads, as on the overview's tile; the sum follows only when there are two parts.
  if (hasOverdue && hasSoon) {
    const owed = sum(overdue.amountNgnApprox, dueSoon.amountNgnApprox)
    parts.push(
      `${approx(overdue.approximate || dueSoon.approximate)}${wholeNaira(owed)} owed in all`,
    )
  }
  return [...parts, ...late].join(' · ')
}

/** "₦8,000,000.00 · £4,900.00": owed per currency, only when a foreign currency is in it. */
export function owedCurrencyLine({ overdue, dueSoon }: Totals): string | null {
  if (!overdue.approximate && !dueSoon.approximate) return null
  const by = new Map<string, string>()
  for (const c of [...overdue.byCurrency, ...dueSoon.byCurrency]) {
    by.set(c.currency, sum(by.get(c.currency) ?? '0.00', c.amount))
  }
  // NGN first, then A–Z, as the server orders each part.
  const order = [...by.keys()].sort((a, b) =>
    a === 'NGN' ? -1 : b === 'NGN' ? 1 : a.localeCompare(b),
  )
  return order.map((c) => moneyText(by.get(c) ?? '0.00', c as Currency)).join(' · ')
}

/** The chips with their counts, in the spec's order: Overdue, Due this week, All. */
export function owedChips(counts: OwedList['counts'] | undefined) {
  const label = (text: string, count: number | undefined) =>
    count === undefined ? text : `${text} · ${count.toLocaleString('en-NG')}`
  return [
    { value: 'overdue', label: label('Overdue', counts?.overdue) },
    { value: 'due_soon', label: label(OWED_COPY.dueThisWeek, counts?.dueSoon) },
    { value: 'all', label: label('All', counts?.all) },
  ] as const satisfies readonly { value: NonNullable<OwedSearch['show']> | 'all'; label: string }[]
}

/** How late: the bucket (amber under 31 days, rose from 31), or amber *Due this week*. */
export function owedBadge(row: OwedRow): { tone: StatusTone; label: string } {
  return row.overdue
    ? bucketBadge(row.overdue.bucket)
    : { tone: 'amber', label: OWED_COPY.dueThisWeek }
}

/**
 * The Owed cell: the overdue amount over what falls due this week ("+ ₦4,200,000.00 due 28 Dec"),
 * or, with nothing overdue, the amount due over "due 28 Dec"; "≈ ₦19,375,000" for a foreign sale.
 */
export function owedLines(row: OwedRow): {
  main: string
  /** Under the amount: what else falls due, or when. Amount and date are kept whole apart. */
  note: { amount: string | null; due: string } | null
  ngn: string | null
} {
  const currency = row.currency as Currency
  const soon = row.dueSoon
  const due = soon ? `due ${formatDayMonth(soon.firstDueOn)}` : null
  const ngn = currency === 'NGN' ? null : `≈ ${wholeNaira(row.owedNgnApprox)}`
  if (row.overdue) {
    return {
      main: moneyText(row.overdue.amount, currency),
      note: soon && due ? { amount: `+ ${moneyText(soon.amount, currency)}`, due } : null,
      ngn,
    }
  }
  return {
    main: moneyText(soon?.amount ?? row.owed, currency),
    note: due ? { amount: null, due } : null,
    ngn,
  }
}

/** The next due date when it says something the row doesn't already ("due 28 Dec"). */
export function nextDueBeyond(row: OwedRow): string | null {
  if (!row.nextDueOn || row.nextDueOn === row.dueSoon?.firstDueOn) return null
  return dueDateText(row.nextDueOn)
}

/** "1 Oct 2026 · 75 days" since the oldest unpaid instalment; null when nothing is overdue. */
export function oldestLine(row: OwedRow): string | null {
  return row.overdue
    ? `${dueDateText(row.overdue.oldestDueOn)} · ${plural(row.overdue.days, 'day')}`
    : null
}

/** "1 Jan 2027", or "—" when no instalment is left to fall due. */
export function nextDueText(row: OwedRow): string {
  return row.nextDueOn ? dueDateText(row.nextDueOn) : '—'
}

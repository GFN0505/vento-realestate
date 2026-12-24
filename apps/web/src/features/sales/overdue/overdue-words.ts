import {
  CALL_OUTCOME_LABELS,
  type Currency,
  dueDateText,
  moneyText,
  type OverdueRow,
  type OverdueTotals,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDayMonth } from '@vento/ui/lib/format'
import type { OverdueBucketChip } from './overdue-search'

/* Overdue buyers' words (Sales slice 7 plan §6, ux-writing: facts, age, next step; never shame). */

const n = (count: number) => count.toLocaleString('en-NG')
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${n(count)} ${count === 1 ? one : many}`

/** "12600000.50" → "₦12,600,001": a headline figure in whole naira, rounded half up. */
export function wholeNaira(amount: string): string {
  const [whole = '0', kobo = '00'] = amount.split('.')
  const rounded = BigInt(whole) + (Number(kobo.padEnd(2, '0').slice(0, 2)) >= 50 ? 1n : 0n)
  return `₦${rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
}

/**
 * "₦12,600,000 overdue · 1 buyer", with "≈" when a foreign sale is in it (each at its own fixed
 * rate, question 7).
 */
export function totalsLine(totals: OverdueTotals): string {
  const approx = totals.approximate ? '≈ ' : ''
  return `${approx}${wholeNaira(totals.amountNgnApprox)} overdue · ${plural(totals.buyers, 'buyer')}`
}

/** "₦8,000,000.00 · £4,900.00": per currency, only when a foreign currency is in the total. */
export function currencyLine(totals: OverdueTotals): string | null {
  if (!totals.approximate) return null
  return totals.byCurrency.map((c) => moneyText(c.amount, c.currency as Currency)).join(' · ')
}

export const BUCKET_CHIPS: readonly { value: OverdueBucketChip | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: '1-30', label: '1–30 days' },
  { value: '31-60', label: '31–60 days' },
  { value: '61-90', label: '61–90 days' },
  { value: '90+', label: '90+ days' },
]

/** Under 31 days reads amber; from 31 days rose (DOMAIN: overdue is a problem colour). */
export function bucketBadge(bucket: OverdueRow['bucket']): { tone: StatusTone; label: string } {
  const label = bucket === '90+' ? '90+ days' : `${bucket.replace('-', '–')} days`
  return { tone: bucket === '1-30' ? 'amber' : 'rose', label }
}

/** "3 instalments · ₦12,600,000.00". */
export function overdueText(row: Pick<OverdueRow, 'rows' | 'amount' | 'currency'>): string {
  return `${plural(row.rows, 'instalment')} · ${moneyText(row.amount, row.currency as Currency)}`
}

/** "≈ ₦19,375,000" beside a foreign amount; null for naira. */
export function ngnBeside(row: Pick<OverdueRow, 'currency' | 'amountNgnApprox'>): string | null {
  return row.currency === 'NGN' ? null : `≈ ${wholeNaira(row.amountNgnApprox)}`
}

/** "₦12,600,000.00 · 75 days": what's owed, under the name in Log call. */
export function owedText(row: Pick<OverdueRow, 'amount' | 'currency' | 'days'>): string {
  return `${moneyText(row.amount, row.currency as Currency)} · ${plural(row.days, 'day')}`
}

/** "1 Oct 2026 · 75 days". */
export function oldestText(row: Pick<OverdueRow, 'oldestDueOn' | 'days'>): string {
  return `${dueDateText(row.oldestDueOn)} · ${plural(row.days, 'day')}`
}

/**
 * The last contact in two short lines, so neither is ever cut off: "Called 12 Dec · No answer"
 * (or "Reminder 14 Dec", "—") and, under it, the sale's promise "Promised 20 Dec" (its newest
 * call's, while today or later).
 */
export function lastContactLines(row: Pick<OverdueRow, 'lastContact' | 'promiseOn'>): {
  first: string
  promise: string | null
} {
  const c = row.lastContact
  const promise = row.promiseOn ? `Promised ${formatDayMonth(row.promiseOn)}` : null
  if (!c) return { first: '—', promise }
  if (c.kind === 'reminder') return { first: `Reminder ${formatDayMonth(c.at)}`, promise }
  // A promise says itself on line 2; Reached needs no word.
  const outcome =
    c.outcome === 'reached' || c.outcome === 'promised_to_pay'
      ? null
      : CALL_OUTCOME_LABELS[c.outcome]
  return {
    first: [`Called ${formatDayMonth(c.at)}`, outcome].filter(Boolean).join(' · '),
    promise,
  }
}

/** "4:12 pm in London" for a buyer abroad; null at home or when the zone is unknown. */
export function localTimeText(timeZone: string | null, now: Date = new Date()): string | null {
  if (!timeZone || timeZone === 'Africa/Lagos') return null
  try {
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(now)
    const place = timeZone.split('/').pop()?.replaceAll('_', ' ') ?? timeZone
    return `${time.replace(/\s?([ap])m$/i, ' $1m')} in ${place}`
  } catch {
    return null
  }
}

export const OVERDUE_COPY = {
  title: 'Overdue buyers',
  search: 'Search buyer, phone, unit or SUB',
  empty: 'No overdue buyers. Everyone’s up to date.',
  filteredEmpty: 'No overdue buyers match these filters',
  filteredHint: 'Try another bucket, or clear the filters to see everyone behind.',
  clearFilters: 'Clear filters',
  loadError: 'Overdue buyers couldn’t load. Check your connection and try again.',
  logCall: 'Log call',
  sendReminder: 'Send reminder',
  select: 'Select',
  done: 'Done',
  tooMany: (max: number) => `You can send up to ${max} reminders at a time.`,
  selected: (count: number) => `${n(count)} selected`,
  noEmailFor: (count: number) => `No email for ${n(count)}`,
} as const

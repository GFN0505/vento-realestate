import { type Currency, Decimal, dueDateText, formatAmount } from '@vento/shared'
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

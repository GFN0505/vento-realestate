import {
  type ApprovalChange,
  type Currency,
  Decimal,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  moneyText,
} from '@vento/shared'

// How a journal's lines read on its approval (Finance slice 5 plan §5 "describe"), for posting
// and for reversing.

/** How many lines approvers see one by one; the rest are counted. */
export const LINES_SHOWN = 20

export type DescribedLine = {
  code: string
  account_name: string
  debit: string
  credit: string
  currency: Currency
  currency_amount: string
  fx_rate: string | null
  fx_rate_source: keyof typeof FX_RATE_SOURCE_LABELS | null
  fx_rate_date: string | null
  project_name: string | null
  other_company: string | null
  memo: string | null
}

/** "₦1,960.00", "₦1,960.2525": the rate as typed, never fewer than two places. */
export function rateText(rate: string): string {
  const d = new Decimal(rate)
  const places = Math.max(2, d.decimalPlaces())
  const [whole = '0', minor = ''] = d.toFixed(places).split('.')
  return `₦${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${minor}`
}

/**
 * "Dr 1240 Prepayments" → "₦1,250,000.00 · Project Victoria Gardens Phase 1 · Site insurance";
 * a foreign line "£12,600.00 at ₦1,960.00 · CBN · 13 Dec 2026 · ₦24,696,000.00".
 */
export function lineChange(l: DescribedLine): ApprovalChange {
  const debit = new Decimal(l.debit).gt(0)
  const ngn = moneyText(debit ? l.debit : l.credit, 'NGN')
  const parts: string[] = []
  if (l.currency !== 'NGN' && l.fx_rate && l.fx_rate_source && l.fx_rate_date) {
    const amount = moneyText(new Decimal(l.currency_amount).abs(), l.currency)
    parts.push(`${amount} at ${rateText(l.fx_rate)}`, FX_RATE_SOURCE_LABELS[l.fx_rate_source])
    parts.push(dueDateText(l.fx_rate_date), ngn)
  } else {
    parts.push(ngn)
  }
  if (l.project_name) parts.push(`Project ${l.project_name}`)
  if (l.other_company) parts.push(`Other company ${l.other_company}`)
  if (l.memo) parts.push(l.memo)
  return {
    field: `${debit ? 'Dr' : 'Cr'} ${l.code} ${l.account_name}`,
    before: null,
    after: parts.join(' · '),
  }
}

/** "Yes", or "No · ₦0.01 more in debits" (send refuses that; it shows a request gone stale). */
export function balancedText(lines: readonly DescribedLine[]): string {
  const net = lines.reduce((t, l) => t.plus(l.debit).minus(l.credit), new Decimal(0))
  if (net.isZero()) return 'Yes'
  return `No · ${moneyText(net.abs(), 'NGN')} more in ${net.gt(0) ? 'debits' : 'credits'}`
}

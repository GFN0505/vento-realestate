import {
  Decimal,
  type FxRateSource,
  type RecordRefundPaymentParsed,
  type RefundSummary,
  recordRefundPaymentInput,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { problemsOf } from '@/features/sales/form-parts'
import { REFUND_COPY } from './refund-words'

/* Record refund payment's values and checks, before the server checks them all again. */

export type RefundValues = {
  amount: string
  paidOn: string
  collectionAccountId: string
  bankReference: string
  note: string
  /** A foreign plan's rate for this payment; null for naira. */
  fx: { rate: string; source: FxRateSource | ''; date: string; why: string } | null
}

export const REFUND_FIELDS = [
  'amount',
  'paidOn',
  'collectionAccountId',
  'fx.rate',
  'fx.source',
  'fx.date',
  'bankReference',
  'note',
] as const

/** What's outstanding, paid today, from the remembered (or only) account. */
export function startValues(r: RefundSummary, today: string, accountId: string): RefundValues {
  return {
    amount: r.outstanding,
    paidOn: today,
    collectionAccountId: accountId,
    bankReference: '',
    note: '',
    fx: r.currency === 'NGN' ? null : { rate: '', source: '', date: today, why: '' },
  }
}

export function touched(v: RefundValues, start: RefundValues): boolean {
  return (
    v.amount !== start.amount ||
    v.paidOn !== start.paidOn ||
    v.bankReference.trim() !== '' ||
    v.note.trim() !== '' ||
    (v.fx?.rate ?? '') !== (start.fx?.rate ?? '')
  )
}

type Parsed =
  | { ok: true; input: RecordRefundPaymentParsed }
  | { ok: false; problems: Record<string, string> }

/**
 * The shared schema's answer in the person's words, plus what only the sheet knows: not more than
 * is still due, and a day from the sale's ending to today.
 */
export function parseRefund(
  r: RefundSummary,
  v: RefundValues,
  extra: { requestKey: string; today: string; endedOn: string | null; number: string },
): Parsed {
  // The shared rate check works the rate out as a number: give it one it can read, and say what's
  // wrong with the typed text ourselves.
  const rate = v.fx?.rate.trim() ?? ''
  const rateReadable = /^\d{1,12}(\.\d{1,6})?$/.test(rate)
  const result = recordRefundPaymentInput.safeParse({
    refundId: r.id,
    amount: v.amount.trim(),
    paidOn: v.paidOn,
    collectionAccountId: v.collectionAccountId,
    bankReference: v.bankReference,
    note: [v.note.trim(), v.fx?.why.trim()].filter(Boolean).join(' · '),
    fx: v.fx ? { rate: rateReadable ? rate : '0', source: v.fx.source, date: v.fx.date } : null,
    requestKey: extra.requestKey,
  })
  const found = result.success ? {} : problemsOf(result.error)
  if (found.amount) found.amount = 'Enter the amount paid back'
  if (found.collectionAccountId) found.collectionAccountId = 'Pick the account it was paid from'
  if (found.paidOn) found.paidOn = 'Pick the day the bank paid it'
  if (v.fx && !rateReadable) found['fx.rate'] = 'Enter the rate, like 1960 or 1960.25'
  if (found['fx.source']) found['fx.source'] = 'Pick where the rate came from'
  if (found['fx.date']) found['fx.date'] = 'Pick the rate date'
  const amount = /^\d+(\.\d{1,2})?$/.test(v.amount.trim()) ? new Decimal(v.amount.trim()) : null
  if (amount?.gt(r.outstanding)) found.amount = REFUND_COPY.overDue(r.outstanding, r.currency)
  if (v.fx?.date && v.fx.date > extra.today) found['fx.date'] = 'Pick today or an earlier date.'
  if (v.paidOn > extra.today) found.paidOn = 'Pick today or an earlier date.'
  else if (extra.endedOn && v.paidOn && v.paidOn < extra.endedOn)
    // The server's words, so the sheet and a refusal from it read the same.
    found.paidOn = `Pick ${formatDate(extra.endedOn)} or later: ${extra.number} ended then.`
  if (result.success && Object.keys(found).length === 0) return { ok: true, input: result.data }
  return { ok: false, problems: found }
}

/** The amount's own problem, checked as the field loses focus; null when it reads fine. */
export function amountProblem(r: RefundSummary, amount: string): string | null {
  const a = amount.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(a) || new Decimal(a).lte(0)) return 'Enter the amount paid back'
  if (new Decimal(a).gt(r.outstanding)) return REFUND_COPY.overDue(r.outstanding, r.currency)
  return null
}

/** Server refusals that belong to one field, shown there rather than in the footer. */
export const REASON_FIELDS: Readonly<Record<string, string>> = {
  paid_on: 'paidOn',
  // The books' start or a locked month: said under the date, with what was typed kept.
  books_before_start: 'paidOn',
  books_locked: 'paidOn',
  fx_needed: 'fx.rate',
  fx_date_invalid: 'fx.date',
  over_due: 'amount',
}

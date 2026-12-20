import {
  accountTail,
  CURRENCY_SYMBOLS,
  type Currency,
  Decimal,
  dueDateText,
  keptByTerms,
  moneyText,
  type RefundPayment,
  type RefundSummary,
} from '@vento/shared'

/* Refund copy (payments spec slice 5, Sales slice 7 plan §6). Never AML words: buyers' money. */

const cur = (c: string) => c as Currency

/** "15", "12.5": a stored percent as a person reads it. */
const percentText = (p: string) => (p.includes('.') ? p.replace(/0+$/, '').replace(/\.$/, '') : p)

/** "Refund due ₦36,210,000.00 · ₦10,000,000.00 paid", "Refund paid ₦23,800,000.00". */
export function refundHeadline(r: Pick<RefundSummary, 'due' | 'refunded' | 'currency' | 'status'>) {
  const due = moneyText(r.due, cur(r.currency))
  if (r.status === 'paid') return `Refund paid ${due}`
  if (r.status === 'due') return `Refund due ${due}`
  return `Refund due ${due} · ${moneyText(r.refunded, cur(r.currency))} paid`
}

/**
 * Where the kept amount came from, under *Kept* in the card's breakdown: "Clause 9.2 · 15%",
 * "No refund terms", and when the deduction was changed "Terms: clause 9.2 · 15%,
 * ₦4,200,000.00" with "Deduction changed: Hardship agreed by the MD" under it.
 */
export function keptBasis(r: RefundSummary): { basis: string; changed: string | null } {
  const c = cur(r.currency)
  const percent = `${percentText(r.termsPercent)}%`
  const noTerms = new Decimal(r.termsPercent).isZero() && r.clause === null
  if (r.changeReason === null) {
    if (noTerms) return { basis: 'No refund terms', changed: null }
    return { basis: r.clause ? `Clause ${r.clause} · ${percent}` : percent, changed: null }
  }
  const clause = r.clause ? `clause ${r.clause} · ` : ''
  const terms = keptByTerms(r.received, r.termsPercent)
  return {
    basis: `Terms: ${clause}${percent}, ${moneyText(terms, c)}`,
    changed: `Deduction changed: ${r.changeReason}`,
  }
}

/** "₦1,960/£": a payment's own rate. */
export function rateText(currency: string, rate: string): string {
  return `${moneyText(rate, 'NGN').replace(/\.00$/, '')}/${CURRENCY_SYMBOLS[cur(currency)]}`
}

/**
 * One payment: "₦10,000,000.00" · "20 Nov 2026 · Zenith Bank ··1234 · Ref TRF-1 · Aisha Bello";
 * a foreign one also "≈ ₦9,800,000.00 at ₦1,960/£".
 */
export function paymentWords(p: RefundPayment): {
  amount: string
  ngn: string | null
  meta: string
} {
  const ngn =
    p.currency === 'NGN' || !p.fx
      ? null
      : `≈ ${moneyText(p.amountNgn, 'NGN')} at ${rateText(p.currency, p.fx.rate)}`
  const meta = [
    dueDateText(p.paidOn),
    `${p.account.bankName} ${p.account.accountTail}`,
    p.bankReference ? `Ref ${p.bankReference}` : null,
    p.recordedByName,
  ]
    .filter(Boolean)
    .join(' · ')
  return { amount: moneyText(p.amount, cur(p.currency)), ngn, meta }
}

export const REFUND_COPY = {
  title: 'Refund',
  record: 'Record refund payment',
  loadError: 'The refund couldn’t load. Check your connection and try again.',
  noPayments: 'Nothing paid back yet. Record each payment once the bank has paid it.',
  /** "Record ₦36,210,000.00 refund". */
  confirm: (amount: string, currency: string) =>
    /^\d+(\.\d{1,2})?$/.test(amount) && new Decimal(amount).gt(0)
      ? `Record ${moneyText(new Decimal(amount).toFixed(2), cur(currency))} refund`
      : 'Record refund',
  overDue: (outstanding: string, currency: string) =>
    `Only ${moneyText(outstanding, cur(currency))} is still due.`,
  recorded: (amount: string, currency: string) =>
    `Refund of ${moneyText(amount, cur(currency))} recorded`,
  accountOption: (a: { bankName: string; accountNumber: string; currency: string }) =>
    `${a.bankName} ${accountTail(a.accountNumber)} · ${a.currency}`,
} as const

// Payments slice 2 (plan §2, spec *Receipt*, *Reversal*): receipts, their methods and statuses,
// and the words the screens, the PDF and the email share. Product configuration, not statutory
// rules: the AML cash limits are `statutory_rules` rows (aml.cash_limit_individual / _company).

/** `opening` is slice 3's "Paid before Vento Real Estate" line (no number, PDF or posting). */
export const RECEIPT_KINDS = ['receipt', 'opening'] as const
export type ReceiptKind = (typeof RECEIPT_KINDS)[number]

/** `card` only arrives from Paystack (slice 7); people record the others. */
export const RECEIPT_METHODS = [
  'bank_transfer',
  'foreign_transfer',
  'pos',
  'cash',
  'cheque',
  'card',
] as const
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number]

export const RECORDABLE_METHODS = [
  'bank_transfer',
  'foreign_transfer',
  'pos',
  'cash',
  'cheque',
] as const satisfies readonly ReceiptMethod[]

export const RECEIPT_METHOD_LABELS: Readonly<Record<ReceiptMethod, string>> = {
  bank_transfer: 'Bank transfer',
  foreign_transfer: 'Foreign transfer',
  pos: 'POS',
  cash: 'Cash',
  cheque: 'Cheque',
  card: 'Card',
}

/** `held`: large cash waiting for AML review; it counts on the balance all the same. */
export const RECEIPT_STATUSES = ['recorded', 'held', 'reversed'] as const
export type ReceiptStatus = (typeof RECEIPT_STATUSES)[number]

/**
 * Why cash is held for AML review: one receipt at or above the limit (or no limit for the day),
 * the buyer's cash on one day adding up to it (structuring, owner 13 Dec 2026), or a foreign cash
 * receipt whose rate is more than the FX tolerance off the sale's rate.
 */
export const HOLD_REASONS = ['cash_limit', 'structuring', 'fx_rate'] as const
export type HoldReason = (typeof HOLD_REASONS)[number]
export const HOLD_REASON_LABELS: Record<HoldReason, string> = {
  cash_limit: 'Cash at or above the limit',
  structuring: 'Same-day cash adds up to the limit',
  fx_rate: "The rate is far from the sale's rate",
}

export const RECEIPT_STATUS_LABELS: Readonly<Record<ReceiptStatus, string>> = {
  recorded: 'Recorded',
  held: 'Held for AML review',
  reversed: 'Reversed',
}

export const REVERSAL_REASONS = [
  'recorded_twice',
  'wrong_subscription',
  'wrong_amount',
  'recalled_by_bank',
  'aml_review',
  'other',
] as const
export type ReversalReason = (typeof REVERSAL_REASONS)[number]

export const REVERSAL_REASON_LABELS: Readonly<Record<ReversalReason, string>> = {
  recorded_twice: 'Recorded twice',
  wrong_subscription: 'Wrong subscription',
  wrong_amount: 'Wrong amount',
  recalled_by_bank: 'Payment recalled by the bank',
  aml_review: 'AML review',
  other: 'Other',
}

/**
 * Reversing a receipt that came through Paystack for one of these reasons puts its money back in
 * Unmatched money in to be matched again (Finance slice 13; owner, 31 Dec 2026): Paystack still
 * holds it. `recalled_by_bank` and `recorded_twice` reverse out of Paystack clearing as any
 * receipt does (the money left, or was never there twice); `aml_review` doesn't go back either,
 * so nobody can quietly match again what a checker reversed.
 */
export const REQUEUE_REVERSAL_REASONS = [
  'wrong_subscription',
  'wrong_amount',
  'other',
] as const satisfies readonly ReversalReason[]

export const requeuesOnReversal = (reason: ReversalReason): boolean =>
  (REQUEUE_REVERSAL_REASONS as readonly ReversalReason[]).includes(reason)

/** The same reference and amount in the company within this many days warns (never blocks). */
export const DUPLICATE_WINDOW_DAYS = 90
export const BANK_REFERENCE_MAX = 80
export const RECEIPT_NOTE_MAX = 300
export const REVERSAL_NOTE_MIN = 3
export const REVERSAL_NOTE_MAX = 500
export const CLEAR_NOTE_MIN = 3
export const CLEAR_NOTE_MAX = 500

/** "RCT-0031": a receipt's number, per organization, gap-free in practice (one counter row). */
export function receiptRef(n: number): string {
  return `RCT-${String(n).padStart(4, '0')}`
}

/** What a new receipt's method defaults to: a foreign plan's money arrives by foreign transfer. */
export function defaultMethodFor(currency: string): ReceiptMethod {
  return currency === 'NGN' ? 'bank_transfer' : 'foreign_transfer'
}

/** "Bank narration, teller or POS slip number" compared as the bank sends it: case and spaces ignored. */
export function referenceKey(reference: string): string {
  return reference.replace(/\s/g, '').toLowerCase()
}

/** "··6789": an account number on screens that don't need all of it, and in the audit trail. */
export function accountTail(accountNumber: string): string {
  return `··${accountNumber.slice(-4)}`
}

/** "a••••@gmail.com": the buyer's email on the Record receipt sheet. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}••••@${domain}`
}

/** The AML hold's sentence (spec *UI copy*), with the limit the rule gave. */
export const HELD_FOR_REVIEW = 'Held for AML review'
export const RECEIPT_HELD_MESSAGE = "Held for AML review. The receipt goes out once it's cleared."

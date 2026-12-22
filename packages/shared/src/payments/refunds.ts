import { Decimal, toMoneyString } from '../common/decimal'

// Refunds (Sales slice 7 plan §2, payments spec *Refund quote and refunds*): when a sale with money
// received ends, the project's refund terms say what share the developer keeps. The share applies
// to everything received (charges, the opening position and credit included) and is rounded half
// up to the kobo or cent; the rest is the refund due. Someone may change what is kept, from 0 to
// all of it, with a reason. Contract terms per project, a product setting: not statutory.

/** How a sale ended; each has its own refund terms. */
export const REFUND_KINDS = ['cancelled', 'defaulted'] as const
export type RefundKind = (typeof REFUND_KINDS)[number]

export const REFUND_STATUSES = ['due', 'part_paid', 'paid'] as const
export type RefundStatus = (typeof REFUND_STATUSES)[number]

export const REFUND_STATUS_LABELS: Readonly<Record<RefundStatus, string>> = {
  due: 'Refund due',
  part_paid: 'Part paid',
  paid: 'Refund paid',
}

/** "9.1": the contract clause the share comes from. */
export const REFUND_CLAUSE_MAX = 20
export const CHANGE_REASON_MIN = 3
export const CHANGE_REASON_MAX = 300
export const REFUND_NOTE_MAX = 300
export const REFUND_REFERENCE_MAX = 80

export type RefundQuoteInput = {
  /** Counted receipts, "42600000.00". */
  received: string
  /** "15.00": the project's terms for how the sale ended. */
  termsPercent: string
  clause: string | null
  /** A changed deduction: what is kept instead, with why. */
  keptOverride?: { amount: string; reason: string } | null
}

export type RefundQuote = {
  received: string
  termsPercent: string
  clause: string | null
  kept: string
  due: string
  /** What the terms would keep; differs from `kept` only when changed. */
  termsKept: string
  changeReason: string | null
}

/** received × percent ÷ 100, half up to the kobo or cent (Postgres `round(numeric, 2)` agrees). */
export function keptByTerms(received: string, termsPercent: string): string {
  return toMoneyString(new Decimal(received).times(termsPercent).div(100))
}

/**
 * The refund quote. Throws RangeError when a changed deduction is below 0 or above what was
 * received (the schema refuses it first, with words).
 */
export function refundQuote(input: RefundQuoteInput): RefundQuote {
  const received = new Decimal(input.received)
  const termsKept = keptByTerms(input.received, input.termsPercent)
  const override = input.keptOverride ?? null
  const kept = override ? new Decimal(override.amount) : new Decimal(termsKept)
  if (kept.lt(0) || kept.gt(received)) {
    throw new RangeError('What is kept must be from 0 to what was received')
  }
  return {
    received: toMoneyString(received),
    termsPercent: new Decimal(input.termsPercent).toFixed(2),
    clause: input.clause,
    kept: toMoneyString(kept),
    due: toMoneyString(received.minus(kept)),
    termsKept,
    changeReason: override ? override.reason : null,
  }
}

/** Due → part paid → paid, from what has been paid back. */
export function refundStatus(due: string, refunded: string): RefundStatus {
  const paid = new Decimal(refunded)
  if (paid.gte(due)) return 'paid'
  return paid.gt(0) ? 'part_paid' : 'due'
}

import {
  CHANGE_REASON_MAX,
  CHANGE_REASON_MIN,
  type Currency,
  Decimal,
  dueDateText,
  END_NOTE_MAX,
  END_NOTE_MIN,
  END_REASONS_BY_KIND,
  type EndKind,
  type EndQuote,
  type EndReason,
  type EndSubscriptionInput,
  moneyText,
  type RefundQuoteView,
  refundQuote,
} from '@vento/shared'

/*
 * The end sheet's draft, its checks before sending (the same rules the API applies again) and the
 * refund it would give with a changed deduction, worked out here with the shared `refundQuote` so
 * the figures move as someone types.
 */

export type EndDraft = {
  reason: EndReason
  effectiveOn: string
  note: string
  /** **Change deduction** is open. */
  changing: boolean
  keptAmount: string
  keptReason: string
}

export const END_FIELDS = ['reason', 'effectiveOn', 'keptAmount', 'keptReason', 'note'] as const
export type EndField = (typeof END_FIELDS)[number]
export type EndProblems = Partial<Record<EndField, string>>

/** Filled in (plan §1): the kind's first reason, today, nothing changed. */
export function startDraft(kind: EndKind, today: string): EndDraft {
  return {
    reason: END_REASONS_BY_KIND[kind][0] ?? 'other',
    effectiveOn: today,
    note: '',
    changing: false,
    keptAmount: '',
    keptReason: '',
  }
}

const MONEY = /^\d{1,12}(\.\d{1,2})?$/

/** A changed deduction that can be worked out: an amount from 0 to what was received. */
function keptOk(amount: string, received: string): boolean {
  return MONEY.test(amount) && !new Decimal(amount).gt(received)
}

/**
 * The deduction was really changed: **Change deduction** is open with an amount other than the
 * terms'. Opening it alone changes nothing, so it asks no reason and sends no override.
 */
export function deductionChanged(q: RefundQuoteView, d: EndDraft): boolean {
  if (!d.changing) return false
  if (!keptOk(d.keptAmount, q.received)) return true
  return !new Decimal(d.keptAmount).eq(q.termsKept)
}

export function draftProblems(
  d: EndDraft,
  o: { kind: EndKind; today: string; subscribedOn: string; quote: RefundQuoteView | null },
): EndProblems {
  const p: EndProblems = {}
  if (!END_REASONS_BY_KIND[o.kind].includes(d.reason)) {
    p.reason = 'Choose a reason'
  }
  if (!d.effectiveOn || d.effectiveOn < o.subscribedOn || d.effectiveOn > o.today) {
    p.effectiveOn = `Pick a date from ${dueDateText(o.subscribedOn)} to today.`
  }
  const note = d.note.trim()
  if (note.length < END_NOTE_MIN) p.note = 'Say why, in a few words'
  else if (note.length > END_NOTE_MAX) p.note = `Keep it under ${END_NOTE_MAX} characters`
  if (o.quote && deductionChanged(o.quote, d)) {
    if (!keptOk(d.keptAmount, o.quote.received)) {
      p.keptAmount = `Enter an amount from ${moneyText('0', o.quote.currency as Currency)} to ${moneyText(o.quote.received, o.quote.currency as Currency)}`
    }
    const why = d.keptReason.trim()
    if (why.length < CHANGE_REASON_MIN) p.keptReason = 'Say why, in a few words'
    else if (why.length > CHANGE_REASON_MAX)
      p.keptReason = `Keep it under ${CHANGE_REASON_MAX} characters`
  }
  return p
}

/**
 * The refund as it would be asked: the terms' figures, or with a changed deduction once its amount
 * reads as money from 0 to what was received.
 */
export function quoteNow(q: RefundQuoteView, d: EndDraft): RefundQuoteView & { changed: boolean } {
  if (!deductionChanged(q, d) || !keptOk(d.keptAmount, q.received)) return { ...q, changed: false }
  const next = refundQuote({
    received: q.received,
    termsPercent: q.termsPercent,
    clause: q.clause,
    keptOverride: { amount: new Decimal(d.keptAmount).toFixed(2), reason: d.keptReason },
  })
  return { ...q, kept: next.kept, due: next.due, changed: true }
}

/** What **end** is sent: the version and money the sheet showed (plan §9, `expectedReceived`). */
export function endInput(
  subscriptionId: string,
  quote: EndQuote,
  d: EndDraft,
): EndSubscriptionInput {
  const changed = quote.quote !== null && deductionChanged(quote.quote, d)
  return {
    subscriptionId,
    expectedVersion: quote.version,
    kind: quote.kind,
    reason: d.reason,
    note: d.note.trim(),
    effectiveOn: d.effectiveOn,
    expectedReceived: quote.received,
    keptOverride: changed
      ? { amount: new Decimal(d.keptAmount).toFixed(2), reason: d.keptReason.trim() }
      : null,
  }
}

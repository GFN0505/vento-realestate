import {
  amountNgn,
  type Currency,
  currentScheduleLines,
  displayAmountNgn,
  RESCHEDULE_NOTE_MAX,
  RESCHEDULE_NOTE_MIN,
  type RequestRescheduleInput,
  type RescheduleArgs,
  type RescheduleReason,
  type RescheduleResult,
  type RescheduleStart,
  type SubscriptionDetail,
} from '@vento/shared'
import type { ScheduleTableRow } from '@/features/payments/schedule-table'
import { W } from './reschedule-words'

/*
 * The reschedule sheet's draft (Sales slice 8 plan §6): what starts it, the shared function's
 * input it gives, the checks before sending (the server applies them again), the request it sends
 * and the new rows as the schedule table shows them (a table from 768 px, cards on phones).
 */

export type RescheduleDraft = {
  /** As typed: digits only make a number. */
  months: string
  nextDueOn: string
  reason: RescheduleReason
  note: string
}

export const RESCHEDULE_FORM_FIELDS = ['months', 'nextDueOn', 'reason', 'note'] as const
export type RescheduleField = (typeof RESCHEDULE_FORM_FIELDS)[number]
export type RescheduleProblems = Partial<Record<RescheduleField, string>>

/** **Ask again** fills it from the expired request; otherwise the server's defaults. */
export function startDraft(start: Pick<RescheduleStart, 'defaults' | 'again'>): RescheduleDraft {
  const from = start.again ?? { ...start.defaults, note: '' }
  return {
    months: String(from.months),
    nextDueOn: from.nextDueOn,
    reason: from.reason,
    note: from.note,
  }
}

/** "12" → 12; anything else (empty, "1.5", "12a") is no number, which the function refuses. */
export function monthsOf(text: string): number {
  const t = text.trim()
  return /^\d{1,3}$/.test(t) ? Number(t) : Number.NaN
}

/** The shared function's input: the server's rows, rate and day with what's typed. */
export function previewArgs(
  start: Pick<RescheduleStart, 'lines' | 'currency' | 'rate' | 'today'>,
  draft: Pick<RescheduleDraft, 'months' | 'nextDueOn'>,
): RescheduleArgs {
  return {
    lines: start.lines,
    currency: start.currency as Currency,
    ngnRate: start.rate?.rate ?? null,
    months: monthsOf(draft.months),
    nextDueOn: draft.nextDueOn,
    today: start.today,
  }
}

/** The function's field errors at their fields, then **Why?** (3 to 500 characters). */
export function draftProblems(
  draft: RescheduleDraft,
  result: RescheduleResult,
): RescheduleProblems {
  const problems: RescheduleProblems = {}
  for (const e of result.errors) problems[e.field] ??= e.message
  const note = draft.note.trim().length
  if (note < RESCHEDULE_NOTE_MIN) problems.note = W.errors.note
  else if (note > RESCHEDULE_NOTE_MAX) {
    problems.note = `Keep it under ${RESCHEDULE_NOTE_MAX} characters`
  }
  return problems
}

/** What **Send for approval** sends: what the sheet showed, and the preview's digest. */
export function requestInput(
  start: RescheduleStart,
  draft: RescheduleDraft,
  result: RescheduleResult,
): RequestRescheduleInput {
  return {
    subscriptionId: start.subscription.id,
    expectedVersion: start.subscription.version,
    expectedReceived: start.received,
    months: monthsOf(draft.months),
    nextDueOn: draft.nextDueOn,
    reason: draft.reason,
    note: draft.note.trim(),
    digest: result.digest,
  }
}

/** The approval amount: the balance in naira at the sale's own rate, as the server stores it. */
export function balanceInNaira(start: Pick<RescheduleStart, 'balance' | 'rate'>): string {
  if (!start.rate) return start.balance
  try {
    return amountNgn(start.balance, start.rate.rate)
  } catch {
    // Can't happen from a stored sale (the contract's price check); the server refuses it anyway.
    return start.balance
  }
}

/**
 * The new rows for the table and the phones' cards, in date order (a kept paid part keeps its old
 * date, which can fall among the new ones): "≈ ₦4,268,880" under a foreign amount, and the paid
 * part marked "· part · paid". Display only: the request and its digest keep the function's order.
 */
export function newRows(result: RescheduleResult): ScheduleTableRow[] {
  const rows = result.rows.map((r, i) => ({
    key: `${i}-${r.label}`,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    currency: r.currency,
    amountNgn: null,
    approx: r.currency !== 'NGN' && r.amountNgn ? W.approx(r.amountNgn) : undefined,
    part: r.part,
    partNote: r.part ? PAID_PART : undefined,
  }))
  // Array sort is stable: rows on one date keep the function's order.
  return rows.sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0))
}

const PAID_PART = `${W.card.part} · paid`

/** The sale's current rows with their statuses (*Now*), "≈ ₦" in whole naira on a foreign plan. */
export function nowRows(s: Pick<SubscriptionDetail, 'schedule' | 'lines'>): ScheduleTableRow[] {
  const rate = s.lines.fx?.rate ?? null
  return currentScheduleLines(s.schedule).map((r) => ({
    key: r.id,
    label: r.label,
    dueOn: r.dueOn,
    amount: r.amount,
    currency: r.currency,
    amountNgn: null,
    approx: rate && r.currency !== 'NGN' ? W.approx(displayAmountNgn(r.amount, rate)) : undefined,
    part: r.part,
    status: r.status,
  }))
}

/** The rate the "≈ ₦" use, said once: "at ₦1,960/£, CBN"; null for naira. */
export function rateLine(start: Pick<RescheduleStart, 'currency' | 'rate'>): string | null {
  if (start.currency === 'NGN' || !start.rate) return null
  return W.atRate(start.rate.rate, start.currency as Currency, start.rate.source)
}

import { z } from 'zod'
import { approvalStatus } from '../approvals/schema'
import { currency, id, isoDate } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { INSTALMENT_STATUSES } from '../payments/catalog'
import {
  rescheduleLine,
  rescheduleMonths,
  rescheduleRow,
  rescheduleTotals,
} from '../payments/reschedule-schema'
import { FX_RATE_SOURCES } from './catalog'

// Reschedule a payment plan (Sales slice 8 plan §4, spec reschedule-a-payment-plan.md): the
// reasons, what's in the way, and what `sales.reschedules.start` and `.request` take and give.
// The schedule maths is Payments' (`buildReschedule`); the words are in `reschedule-words.ts`.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

export const RESCHEDULE_REASONS = ['more_time', 'catching_up', 'other'] as const
export type RescheduleReason = (typeof RESCHEDULE_REASONS)[number]

export const RESCHEDULE_REASON_LABELS: Readonly<Record<RescheduleReason, string>> = {
  more_time: 'Buyer asked for more time',
  catching_up: 'Catching up on overdue payments',
  other: 'Other',
}

/** The sheet opens on this reason (plan §2 *Defaults*). */
export const RESCHEDULE_DEFAULT_REASON: RescheduleReason = 'more_time'

/** The **Why?**: 3–500 characters, read by everyone who can view the sale, never by the buyer. */
export const RESCHEDULE_NOTE_MIN = 3
export const RESCHEDULE_NOTE_MAX = 500
export const RESCHEDULE_NOTE_REQUIRED = 'Say why, for the approvers.'

/**
 * What's in the way of a reschedule, in the order checked; the first one is the one shown
 * (spec *Blockers*). `nothing_left`, `only_charges_left` and `deposit_unpaid` are the schedule
 * function's own refusals (`rescheduleRefusal`), so the sheet and the server share one rule.
 */
export const RESCHEDULE_BLOCKERS = [
  'not_active',
  'nothing_left',
  'only_charges_left',
  'deposit_unpaid',
  'cash_held',
  'reversal_waiting',
  'end_waiting',
  'reschedule_waiting',
] as const
export type RescheduleBlockerReason = (typeof RESCHEDULE_BLOCKERS)[number]

export const rescheduleBlocker = z.object({
  reason: z.enum(RESCHEDULE_BLOCKERS),
  message: z.string(),
  /** The receipt to open (held cash, a waiting reversal); null otherwise. */
  receiptId: id.nullable(),
  /** The waiting request to open (a reversal, an ending or a reschedule); null otherwise. */
  requestId: id.nullable(),
})
export type RescheduleBlocker = z.infer<typeof rescheduleBlocker>

export const rescheduleReason = z.enum(RESCHEDULE_REASONS, { message: 'Choose a reason' })

const rescheduleNote = z
  .string()
  .trim()
  .min(RESCHEDULE_NOTE_MIN, { message: RESCHEDULE_NOTE_REQUIRED })
  .max(RESCHEDULE_NOTE_MAX, { message: `Keep it under ${RESCHEDULE_NOTE_MAX} characters` })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

/** `again`: an expired reschedule request of this sale, whose inputs fill the sheet. */
export const startRescheduleInput = z.strictObject({ subscriptionId: id, again: id.optional() })
export type StartRescheduleInput = z.infer<typeof startRescheduleInput>

export const rescheduleStart = z.object({
  subscription: z.object({
    id,
    number: z.number().int().min(1),
    buyerName: z.string(),
    unitNumber: z.string(),
    projectName: z.string(),
    /** The plan's months as sold: "12 months" in the sheet's header. */
    planMonths: z.number().int().min(0),
    contractTotal: amount,
    /** Sent back with **request** (CONFLICT `stale` when it moved). */
    version: z.number().int().min(1),
  }),
  currency,
  /** The sale's own rate, for "≈ ₦" and the approval amount; null for NGN. */
  rate: z.object({ rate: z.string(), source: z.enum(FX_RATE_SOURCES), date: isoDate }).nullable(),
  /** Lagos today, so the browser's preview uses the server's day. */
  today: isoDate,
  received: amount,
  balance: amount,
  credit: amount,
  /** The live rows with what's counted as paid: `buildReschedule`'s input. */
  lines: z.array(rescheduleLine),
  defaults: z.object({ months: z.number().int(), nextDueOn: isoDate, reason: rescheduleReason }),
  /** The expired request's inputs (**Ask again**); null otherwise. */
  again: z
    .object({
      months: z.number().int(),
      nextDueOn: isoDate,
      reason: rescheduleReason,
      note: z.string(),
    })
    .nullable(),
  /** "Rescheduled once before, on 20 Dec 2026." */
  before: z.object({ count: z.number().int().min(0), lastOn: isoDate.nullable() }),
  blockers: z.array(rescheduleBlocker),
})
export type RescheduleStart = z.infer<typeof rescheduleStart>

/** A row's JSON is under 300 characters; 60 months, 10 charges and their parts fit well inside. */
const RESCHEDULE_DIGEST_MAX = 50_000

export const requestRescheduleInput = z.strictObject({
  subscriptionId: id,
  expectedVersion: z.number().int().min(1),
  /**
   * What the sheet showed as received. A payment landing while it was open is CONFLICT
   * `schedule_changed`, so nothing is sent for approval on figures nobody saw.
   */
  expectedReceived: amount,
  months: rescheduleMonths,
  nextDueOn: isoDate,
  reason: rescheduleReason,
  note: rescheduleNote,
  /** `rescheduleDigest` of the preview's rows; the server rebuilds and compares. */
  digest: z.string().min(1).max(RESCHEDULE_DIGEST_MAX),
})
export type RequestRescheduleInput = z.output<typeof requestRescheduleInput>

/** **Send for approval**: the request id and the engine's words ("Sent to Aisha Bello…"). */
export const requestRescheduleResult = z.object({ requestId: id, notice: z.string() })

/**
 * A reschedule waiting for approval ("New schedule waiting for approval by Finance"), with who
 * asked and when, so the banner needs no approvals read.
 */
export const pendingReschedule = z.object({
  requestId: id,
  waitingFor: z.string(),
  /** The viewer asked for it, so **Cancel request** shows. */
  isOwn: z.boolean(),
  requestedAt: z.iso.datetime(),
  /** "Asked by Grace Umeh on 20 Dec 2026." */
  askedBy: z.string(),
})
export type PendingReschedule = z.infer<typeof pendingReschedule>

/** A row as a replaced or current schedule showed it, with what was paid on it. */
export const rescheduleShownRow = z.object({
  label: z.string(),
  dueOn: isoDate,
  amount,
  paid: amount,
  /** The paid part of a split row ("Instalment 3 · part"). */
  part: z.boolean(),
  status: z.enum(INSTALMENT_STATUSES),
})
export type RescheduleShownRow = z.infer<typeof rescheduleShownRow>

export const rescheduleHistoryInput = z.strictObject({ subscriptionId: id })

/** *Earlier schedules*: each replaced version, newest first. */
export const rescheduleHistory = z.object({
  items: z.array(
    z.object({
      /** The version this reschedule replaced: "Version 1". */
      version: z.number().int().min(1),
      /** "24 monthly instalments from 14 Jan 2027". */
      months: z.number().int().min(0),
      firstDueOn: isoDate.nullable(),
      /** Lagos day it was approved: "replaced 22 Mar 2027". */
      replacedOn: isoDate,
      askedBy: z.string(),
      /** In step order. */
      approvedBy: z.array(z.string()),
      reason: rescheduleReason,
      note: z.string(),
      currency,
      /** The rows as they stood when it was approved, struck through with what was paid. */
      rows: z.array(rescheduleShownRow),
    }),
  ),
})
export type RescheduleHistory = z.infer<typeof rescheduleHistory>

export const rescheduleRequestViewInput = z.strictObject({ requestId: id })

/** The approval detail's *Now* and *New* side by side, from the frozen request. */
export const rescheduleRequestView = z.object({
  status: approvalStatus,
  subscriptionId: id,
  inputs: z.object({ months: z.number().int(), nextDueOn: isoDate }),
  reason: rescheduleReason,
  note: z.string(),
  now: z.array(rescheduleShownRow),
  new: z.array(rescheduleRow),
  totals: rescheduleTotals,
  currency,
  rate: z.object({ rate: z.string(), source: z.enum(FX_RATE_SOURCES), date: isoDate }).nullable(),
})
export type RescheduleRequestView = z.infer<typeof rescheduleRequestView>

import {
  currency,
  FX_RATE_SOURCES,
  INSTALMENT_STATUSES,
  RESCHEDULE_NOTE_MAX,
  RESCHEDULE_NOTE_MIN,
  rescheduleMonths,
  rescheduleReason,
  rescheduleRow,
  rescheduleTotals,
  SCHEDULE_CHARGE_DUES,
  SCHEDULE_ROW_KINDS,
} from '@vento/shared'
import { z } from 'zod'

// What a reschedule request freezes (Sales slice 8 plan §5, decision 0051's rule): the money as
// it stood, the inputs, the rows it replaces and the new rows exactly as approvers see them. The
// last approval inserts these rows, never a recomputation on newer data; it only rebuilds them to
// prove nothing moved. 0087's flow guard compares `fromVersion`, `inputs.months`,
// `inputs.nextDueOn`, `money.received` and `money.balance` (each `\d+.\d{2}`) with the record.

/** Plain 2-dp money, as the flow guard reads it. */
const amount = z.string().regex(/^\d{1,12}\.\d{2}$/)

/** A live row when asked, with what was paid on it and its status: *Now* and *Earlier schedules*. */
export const frozenLine = z.object({
  id: z.uuid(),
  position: z.number().int().min(1),
  kind: z.enum(SCHEDULE_ROW_KINDS),
  instalmentNumber: z.number().int().min(1).nullable(),
  chargeId: z.uuid().nullable(),
  chargeDue: z.enum(SCHEDULE_CHARGE_DUES).nullable(),
  label: z.string(),
  dueOn: z.iso.date(),
  amount,
  paid: amount,
  status: z.enum(INSTALMENT_STATUSES),
  /** The paid part of a row an earlier reschedule split. */
  part: z.boolean(),
})
export type FrozenLine = z.infer<typeof frozenLine>

export const reschedulePayload = z.object({
  subscriptionId: z.uuid(),
  /** The version it replaces: existing reschedules + 1 (the flow guard's check). */
  fromVersion: z.number().int().min(1),
  /** Lagos day it was asked; the date window is checked against it again on approval. */
  requestedOn: z.iso.date(),
  inputs: z.object({
    months: rescheduleMonths,
    nextDueOn: z.iso.date(),
    reason: rescheduleReason,
  }),
  /** The **Why?** (also the request's reason). */
  note: z.string().min(RESCHEDULE_NOTE_MIN).max(RESCHEDULE_NOTE_MAX),
  money: z.object({
    /** Σ counted receipts (held cash included), as the flow guard counts them. */
    received: amount,
    /** sha256 of the counted receipts' ids and statuses: any receipt or reversal changes it. */
    receiptSet: z.string().min(1),
    balance: amount,
    credit: amount,
    currency,
  }),
  /** The sale's own rate for a foreign plan ("≈ ₦" and the approval amount); null for NGN. */
  rate: z
    .object({ rate: z.string(), source: z.enum(FX_RATE_SOURCES), date: z.iso.date() })
    .nullable(),
  before: z.array(frozenLine),
  after: z.array(rescheduleRow).min(1),
  /** Unpaid and part-paid rows: voided `rescheduled`. */
  voidIds: z.array(z.uuid()),
  /** Counted allocations of the part-paid rows, each moved to its part row. */
  moves: z.array(
    z.object({
      allocationId: z.uuid(),
      receiptId: z.uuid(),
      amount,
      sourceRowId: z.uuid(),
    }),
  ),
  digest: z.string().min(1),
  totals: rescheduleTotals,
  /** "Overdue now ₦12,600,000.00 · 80 days · cleared by this"; null with nothing overdue. */
  overdue: z.object({ amount, days: z.number().int().min(1) }).nullable(),
  /** "Rescheduled before: once, last on …". */
  revisions: z.object({ count: z.number().int().min(0), lastOn: z.iso.date().nullable() }),
  /** What it replaces: "Version 1 · 24 monthly instalments from 14 Jan 2027". */
  replaced: z.object({ months: z.number().int().min(0), firstDueOn: z.iso.date().nullable() }),
  /** The approval amount: the balance, and in naira at the sale's rate (half up to the kobo). */
  amount: z.object({ value: amount, currency, ngnValue: amount }),
})
export type ReschedulePayload = z.output<typeof reschedulePayload>

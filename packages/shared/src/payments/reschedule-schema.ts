import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { currency, id, isoDate } from '../common/schemas'
import { SCHEDULE_CHARGE_DUES, SCHEDULE_ROW_KINDS } from './catalog'

// A reschedule's input and output (Sales slice 8 plan §2 and §4, decisions 0053 and 0054). The
// same function drives the sheet's preview in the browser and the server's recomputation, which
// never trusts the browser's rows. Money is a 2-dp string in the plan's currency.

const amount = z.string().regex(/^\d{1,12}\.\d{2}$/)

/** New months: on purpose beyond a template's own maximum (a 12-month buyer can go to 30). */
export const RESCHEDULE_MIN_MONTHS = 1
export const RESCHEDULE_MAX_MONTHS = 60
/** The next due date may be today or up to this many months after it (owner question 4). */
export const RESCHEDULE_START_WITHIN_MONTHS = 12

/** The function's own field errors; the sheet and the server's BAD_REQUEST say the same. */
export const RESCHEDULE_FIELD_ERRORS = {
  months: `Pick ${RESCHEDULE_MIN_MONTHS} to ${RESCHEDULE_MAX_MONTHS} months.`,
  beforeToday: 'Pick today or a later date.',
  notADate: 'Enter a valid date',
  /** "Pick a date by 20 Dec 2027." */
  after: (latest: string) => `Pick a date by ${latest}.`,
  /** "40 instalments are too small to round. Use fewer months." */
  tooSmall: (months: number) => `${months} instalments are too small to round. Use fewer months.`,
} as const

/**
 * Why there is nothing to spread, in the blockers' order (spec *Blockers* 2 and 3, plan question
 * 1). Reported by the function, so the sheet and the server's blocker read one rule; the server
 * adds the status, held cash and waiting requests.
 */
export const RESCHEDULE_REFUSALS = ['nothing_left', 'only_charges_left', 'deposit_unpaid'] as const
export type RescheduleRefusal = (typeof RESCHEDULE_REFUSALS)[number]

/** A live schedule row as the function needs it, with what's counted as paid on it. */
export const rescheduleLine = z
  .object({
    id,
    position: z.number().int().min(1),
    kind: z.enum(SCHEDULE_ROW_KINDS),
    instalmentNumber: z.number().int().min(1).nullable(),
    /** The subscription charge a charge row belongs to; null otherwise. */
    chargeId: id.nullable(),
    chargeDue: z.enum(SCHEDULE_CHARGE_DUES).nullable(),
    label: z.string(),
    dueOn: isoDate,
    amount,
    /** Counted allocations (receipts not reversed, held cash included); never above `amount`. */
    paid: amount,
  })
  .refine((l) => new Decimal(l.paid).lte(l.amount), { message: 'Paid is more than the row' })
  .refine((l) => (l.kind === 'charge') === (l.chargeId !== null && l.chargeDue !== null), {
    message: 'Only a charge row names its charge and when it is due',
  })
export type RescheduleLine = z.infer<typeof rescheduleLine>

export const rescheduleMonths = z
  .number({ message: RESCHEDULE_FIELD_ERRORS.months })
  .int({ message: RESCHEDULE_FIELD_ERRORS.months })
  .min(RESCHEDULE_MIN_MONTHS, { message: RESCHEDULE_FIELD_ERRORS.months })
  .max(RESCHEDULE_MAX_MONTHS, { message: RESCHEDULE_FIELD_ERRORS.months })

/** What the person types. The date window depends on today, so the function checks it. */
export const rescheduleInputs = z.strictObject({
  months: rescheduleMonths,
  nextDueOn: isoDate,
})
export type RescheduleInputs = z.infer<typeof rescheduleInputs>

export const rescheduleRow = z.object({
  kind: z.enum(SCHEDULE_ROW_KINDS),
  instalmentNumber: z.number().int().min(1).nullable(),
  chargeId: id.nullable(),
  /** A part row's source (the part-paid row it keeps the paid part of); null otherwise. */
  splitFromRowId: id.nullable(),
  label: z.string(),
  dueOn: isoDate,
  amount,
  currency,
  /** ≈ NGN at the sale's rate, display only; the amount itself for NGN; null without a rate. */
  amountNgn: z.string().nullable(),
  /** The paid part of a split row ("Instalment 3 · part"). */
  part: z.boolean(),
})
export type RescheduleRow = z.infer<typeof rescheduleRow>

export const rescheduleTotals = z.object({
  /** Σ (amount − paid) over the live rows: "Balance stays …". The new non-part rows sum to it. */
  balance: amount,
  /**
   * ≈ NGN of the balance at the sale's rate, half up to the kobo: display only (never capped, as
   * `displayAmountNgn`). The approval amount the server stores (PR 3) must use `amountNgn`, which
   * refuses a figure numeric(14,2) can't hold.
   */
  balanceNgn: amount.nullable(),
  /** The balance less the unpaid charges kept as their own rows: what the months share. */
  spread: amount,
  /** The unpaid charges (or their rest), each re-dated as its own row. */
  carried: amount,
  /** Σ paid on every live row, part payments included: "Paid rows stay as they are · …". */
  paidKept: amount,
  months: z.number().int().min(RESCHEDULE_MIN_MONTHS).max(RESCHEDULE_MAX_MONTHS),
  /** The first new instalment's number: one after the highest one that stays. */
  startNumber: z.number().int().min(1),
  /** Each new instalment but the last, rounded up to the whole naira, pound, dollar or euro. */
  regular: amount,
  /** What's left for the last: above 0 and never more than `regular`. */
  last: amount,
  firstDueOn: isoDate,
  lastDueOn: isoDate,
  /** The full amount of the earliest unpaid or part-paid instalment. */
  oldMonthly: amount,
  /** The last live instalment's date. */
  oldEndsOn: isoDate,
  /** What's overdue today and moves into the new schedule, from its oldest date. */
  overdueMoving: z.object({ amount, since: isoDate }).nullable(),
  /** "Instalment 3: ₦1,000,000.00 paid stays; ₦1,479,167.00 joins the balance." */
  partRows: z.array(z.object({ label: z.string(), paid: amount, rest: amount })),
  /** "Survey fee ₦250,000.00 moves to 1 Jan 2028, with the last instalment." */
  movedCharges: z.array(
    z.object({ label: z.string(), amount, dueOn: isoDate, with: z.enum(SCHEDULE_CHARGE_DUES) }),
  ),
})
export type RescheduleTotals = z.infer<typeof rescheduleTotals>

export const RESCHEDULE_FIELDS = ['months', 'nextDueOn'] as const
/** Which rule refused: the server maps it to its BAD_REQUEST reason, never by the words. */
export const RESCHEDULE_ERROR_CODES = ['months', 'too_small', 'next_due_on'] as const
export const rescheduleError = z.object({
  field: z.enum(RESCHEDULE_FIELDS),
  code: z.enum(RESCHEDULE_ERROR_CODES),
  message: z.string(),
})
export type RescheduleError = z.infer<typeof rescheduleError>

export const rescheduleResult = z.object({
  /** In order: part rows (by source position), with-deposit charges, instalments, with-last charges. */
  rows: z.array(rescheduleRow),
  /** Null with errors or a refusal. */
  totals: rescheduleTotals.nullable(),
  errors: z.array(rescheduleError),
  /** Nothing to spread: the sheet shows the blocker and the server refuses with it. */
  refusal: z.enum(RESCHEDULE_REFUSALS).nullable(),
  /** `rescheduleDigest(rows)`; empty with errors or a refusal. */
  digest: z.string(),
})
export type RescheduleResult = z.infer<typeof rescheduleResult>

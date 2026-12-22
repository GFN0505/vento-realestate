import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { money } from '../common/money'
import { currency, isoDate } from '../common/schemas'
import { lagosTodayIso } from '../projects/days'
import {
  CHARGE_LABEL_MAX,
  MAX_PLAN_MONTHS,
  MAX_SCHEDULE_CHARGES,
  SCHEDULE_CHARGE_DUES,
  SCHEDULE_ROW_KINDS,
} from './catalog'
import { addMonthsKeepDay } from './dates'

// The schedule's input and output (spec *The schedule*, plan §4–§5). The same input drives the
// plan step in the browser, `sales.schedules.preview` and, from Sales slice 3, the server's own
// recomputation when a subscription is created. Money is a 2-dp string in the plan's currency.

const positiveMoney = money.refine((v) => v !== '0.00', { message: 'Enter an amount above 0' })

/** 0–100 with up to 2 decimals, as numeric(5,2) text: "30" → "30.00". */
export const planPercent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, { message: 'Enter a percentage, like 30 or 12.5' })
  .transform((v) => new Decimal(v).toFixed(2))

/** A template's "Deposit at least": 1–100%. */
export const depositMinPercent = planPercent.refine(
  (v) => new Decimal(v).gte(1) && new Decimal(v).lte(100),
  { message: 'Enter a percentage from 1 to 100' },
)

/** An FX rate as numeric(18,6) text: NGN per unit of the foreign currency, above 0. */
const FX_RATE = /^\d{1,12}(\.\d{1,6})?$/

// The refine checks the shape too: zod runs it after a failed regex, and `new Decimal('')` throws.
export const fxRate = z
  .string()
  .trim()
  .regex(FX_RATE, { message: 'Enter the rate, like 1960 or 1960.25' })
  .refine((v) => !FX_RATE.test(v) || new Decimal(v).gt(0), { message: 'Enter a rate above 0' })
  .transform((v) => new Decimal(v).toFixed(6))

/** How far from today (Lagos) a schedule's deposit date may be, either way. */
export const SCHEDULE_DATE_WINDOW_YEARS = 10
export const SCHEDULE_DATE_MESSAGE = `Pick a date within ${SCHEDULE_DATE_WINDOW_YEARS} years of today.`

/**
 * A due date within ±10 years of today in Lagos, so the months added after it stay in 4-digit
 * years (a year-10000 date can't be stored or shown) and a typo like 2206 is caught.
 */
export function withinScheduleWindow(day: string, today: string = lagosTodayIso()): boolean {
  const span = SCHEDULE_DATE_WINDOW_YEARS * 12
  return day >= addMonthsKeepDay(today, -span) && day <= addMonthsKeepDay(today, span)
}

const scheduleDay = isoDate.refine((d) => withinScheduleWindow(d), {
  message: SCHEDULE_DATE_MESSAGE,
})

export const scheduleChargeInput = z.strictObject({
  /** "Legal fee". */
  label: z
    .string()
    .trim()
    .min(1, { message: 'Enter the charge name' })
    .max(CHARGE_LABEL_MAX, { message: `Use ${CHARGE_LABEL_MAX} characters or fewer` }),
  /** In the plan's currency (Sales converts a % or naira charge first, its question 5). */
  amount: positiveMoney,
  due: z.enum(SCHEDULE_CHARGE_DUES),
})
export type ScheduleChargeInput = z.infer<typeof scheduleChargeInput>

/** The deposit as typed: a percentage of the contract price, or an amount (the other is shown). */
export const depositInput = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('percent'), percent: planPercent }),
  z.strictObject({ by: z.literal('amount'), amount: money }),
])
export type DepositInput = z.infer<typeof depositInput>

const months = z
  .number()
  .int({ message: 'Enter whole months' })
  .min(0, { message: 'Enter 0 or more months' })
  .max(MAX_PLAN_MONTHS, { message: `Enter ${MAX_PLAN_MONTHS} months or fewer` })

export const scheduleInput = z.strictObject({
  /** After discount and the plan's price change, before charges; in `currency`. */
  contractPrice: positiveMoney,
  currency,
  /** NGN per unit for a foreign plan, for the "≈ ₦" column only. Ignored for NGN. */
  ngnRate: fxRate.nullish(),
  /** Copied from the template: Sales may take more, never less. */
  depositMinPercent,
  /** Copied from the template: Sales may pick fewer months, never more. */
  maxMonths: months,
  deposit: depositInput,
  /** 0 only when the deposit is the whole price. */
  months,
  /** The offer's valid-until date. */
  depositDueOn: scheduleDay,
  /** Default: one month after the deposit date. */
  firstInstalmentOn: scheduleDay.nullish(),
  charges: z
    .array(scheduleChargeInput)
    .max(MAX_SCHEDULE_CHARGES, { message: `Add up to ${MAX_SCHEDULE_CHARGES} charges` })
    .default([]),
})
export type ScheduleInput = z.input<typeof scheduleInput>
export type ScheduleInputParsed = z.output<typeof scheduleInput>

export const scheduleRow = z.object({
  /** 1-based order: deposit, charges with it, instalments 1…N, charges with the last. */
  position: z.number().int().min(1),
  kind: z.enum(SCHEDULE_ROW_KINDS),
  /** 1…N on instalments, null otherwise. */
  instalmentNumber: z.number().int().min(1).nullable(),
  /** The input charge (0-based) a charge row came from, null otherwise. */
  chargeIndex: z.number().int().min(0).nullable(),
  /** "Deposit", "Full payment", "Legal fee", "Instalment 3". */
  label: z.string(),
  dueOn: isoDate,
  amount: z.string(),
  currency,
  /** ≈ NGN at the plan's rate, display only; the amount itself for NGN; null without a rate. */
  amountNgn: z.string().nullable(),
})
export type ScheduleRow = z.infer<typeof scheduleRow>

export const SCHEDULE_FIELDS = [
  'contractPrice',
  'deposit',
  'months',
  'firstInstalmentOn',
  'charges',
] as const
export type ScheduleField = (typeof SCHEDULE_FIELDS)[number]

export const scheduleError = z.object({ field: z.enum(SCHEDULE_FIELDS), message: z.string() })
export type ScheduleError = z.infer<typeof scheduleError>

export const scheduleTotals = z.object({
  contractPrice: z.string(),
  chargesTotal: z.string(),
  /** Contract price plus charges: what the rows sum to, exactly. */
  total: z.string(),
  /** ≈ NGN of the total at the plan's rate (the amount for NGN); null without a rate. */
  totalNgn: z.string().nullable(),
  deposit: z.string(),
  /** The deposit as a percentage of the contract price, to 2 decimals (display). */
  depositPercent: z.string(),
  depositDueOn: isoDate,
  /** No instalments: "Paid in full with the deposit." */
  fullPayment: z.boolean(),
  months: z.number().int().min(0),
  firstInstalmentOn: isoDate.nullable(),
  /** Each instalment but the last, rounded up to the whole naira, pound, dollar or euro. */
  regularInstalment: z.string().nullable(),
  /** What's left for the last: never more than the regular one, always above 0. */
  lastInstalment: z.string().nullable(),
  lastInstalmentOn: isoDate.nullable(),
})
export type ScheduleTotals = z.infer<typeof scheduleTotals>

export const scheduleResult = z.object({
  /** Empty when there are errors. */
  rows: z.array(scheduleRow),
  totals: scheduleTotals.nullable(),
  errors: z.array(scheduleError),
  /** `kind|due|amount` per row; Sales sends it back on create and a mismatch is refused. */
  digest: z.string(),
})
export type ScheduleResult = z.infer<typeof scheduleResult>

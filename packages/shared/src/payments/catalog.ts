// Payments & collections, slice 1 (plan §2, spec *Payment plan template* and *The schedule*).
// Product limits and the starter plans: configuration of the product, not statutory rules.

/** Live templates an organization may keep (counted under the `plan-templates:<org>` lock). */
export const MAX_LIVE_TEMPLATES = 20
export const TEMPLATE_NAME_MIN = 2
export const TEMPLATE_NAME_MAX = 40
/** Months, up to: 0 only with a 100% deposit (an outright plan). */
export const MAX_PLAN_MONTHS = 120
export const MIN_PRICE_CHANGE_PERCENT = -20
export const MAX_PRICE_CHANGE_PERCENT = 30
/** The first instalment falls after the deposit date and within this many months of it. */
export const FIRST_INSTALMENT_WITHIN_MONTHS = 12
/** Charges a schedule takes (Sales passes the price list's charges; lists hold a few). */
export const MAX_SCHEDULE_CHARGES = 10
export const CHARGE_LABEL_MAX = 60

export const SCHEDULE_ROW_KINDS = ['deposit', 'charge', 'instalment'] as const
export type ScheduleRowKind = (typeof SCHEDULE_ROW_KINDS)[number]

export const SCHEDULE_CHARGE_DUES = ['with_deposit', 'with_last_instalment'] as const
export type ScheduleChargeDue = (typeof SCHEDULE_CHARGE_DUES)[number]

export type StarterTemplate = {
  name: string
  depositMinPercent: string
  maxMonths: number
  isDefault: boolean
}

/**
 * Every organization starts with these (spec, question 3), all at 0% price change so the golden
 * thread's prices hold. Migration 0053 inserts the same four for organizations that existed
 * before it; a test keeps the two equal.
 */
export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  { name: 'Outright', depositMinPercent: '100.00', maxMonths: 0, isDefault: false },
  { name: '6 months', depositMinPercent: '40.00', maxMonths: 6, isDefault: false },
  { name: '12 months', depositMinPercent: '30.00', maxMonths: 12, isDefault: true },
  { name: '24 months', depositMinPercent: '30.00', maxMonths: 24, isDefault: false },
]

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

// Schedule rows (Sales slice 3 PR 3, plan §2): voided, never deleted; reschedules add versions.
export const SCHEDULE_VOID_REASONS = ['lapsed', 'ended', 'rescheduled'] as const
export type ScheduleVoidReason = (typeof SCHEDULE_VOID_REASONS)[number]

/** Derived on read, never stored (decision 0042). */
export const INSTALMENT_STATUSES = [
  'upcoming',
  'due',
  'partially_paid',
  'paid',
  'overdue',
  'void',
] as const
export type InstalmentStatus = (typeof INSTALMENT_STATUSES)[number]

export const INSTALMENT_STATUS_LABELS: Readonly<Record<InstalmentStatus, string>> = {
  upcoming: 'Upcoming',
  due: 'Due',
  partially_paid: 'Part paid',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
}

/** A row is `due` from this many days before its date. */
export const DUE_WINDOW_DAYS = 7

export const OVERDUE_BUCKETS = ['1-30', '31-60', '61-90', '90+'] as const
export type OverdueBucket = (typeof OVERDUE_BUCKETS)[number]

// Reminders (payments slice 4, Sales slice 7 plan §2 and §4, decision 0052). Product rules, fixed
// in Release 1 (R2 makes the schedule a setting), not statutory.

export const REMINDER_KINDS = ['automatic', 'manual'] as const
export type ReminderKind = (typeof REMINDER_KINDS)[number]

/** Email only in Release 1; `whatsapp` is appended when `platform.whatsapp` ships. */
export const REMINDER_CHANNELS = ['email'] as const
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number]

/**
 * `sending` is committed before the email goes; `unknown` is a send that never reported back
 * (a crash), and is never repeated (decision 0052).
 */
export const REMINDER_STATUSES = ['sending', 'sent', 'failed', 'unknown'] as const
export type ReminderStatus = (typeof REMINDER_STATUSES)[number]

export const REMINDER_STAGES = ['before_3', 'due_day', 'after_7', 'after_30'] as const
export type ReminderStage = (typeof REMINDER_STAGES)[number]

/** Days from the due date on which each stage becomes due (3 before, the day, 7 and 30 after). */
export const REMINDER_STAGE_DAYS: Readonly<Record<ReminderStage, number>> = {
  before_3: -3,
  due_day: 0,
  after_7: 7,
  after_30: 30,
}

/** A stage stays sendable this many days after its own (catch-up after a missed run, question 9). */
export const REMINDER_CATCH_UP_DAYS = 2

/** Automatic reminders go out from 08:00 and never from 20:00, Lagos time (question 9). */
export const REMINDER_HOURS_LAGOS = { from: 8, to: 20 } as const

/** Sends of one reminder on its own Lagos day: the first and up to two retries after a transient failure. */
export const REMINDER_MAX_ATTEMPTS = 3

/** Buyers one **Send reminder** may cover (question 8). */
export const MANUAL_REMINDERS_MAX = 50

/** A manual reminder before anything is overdue covers a row due within this many days. */
export const MANUAL_DUE_WITHIN_DAYS = 7

/**
 * A run of promises to pay pauses automatic reminders for at most this many days from its first
 * promise, unless a payment lands in between (owner, 15 Dec 2026).
 */
export const PROMISE_PAUSE_MAX_DAYS = 30
/**
 * The default of `payment_settings.reminder_aml_pause_days`: reminders stay off a sale for this
 * many days after a receipt on it is reversed for AML review (tipping-off). Configuration, per
 * organization; this is only its starting value.
 */
export const REMINDER_AML_PAUSE_DAYS_DEFAULT = 90

/** Mailer failure kinds a reminder keeps (`skipped`: not allowed to send here, e.g. staging). */
export const REMINDER_FAILURES = ['inactive', 'rejected', 'transient', 'config', 'skipped'] as const
export type ReminderFailure = (typeof REMINDER_FAILURES)[number]

/**
 * The stage a row reaches on `daysPastDue` (today − due date), within its catch-up window, or
 * null. The windows never overlap, so a row has at most one stage on a day.
 */
export function reminderStageOn(daysPastDue: number): ReminderStage | null {
  for (const stage of REMINDER_STAGES) {
    const from = REMINDER_STAGE_DAYS[stage]
    if (daysPastDue >= from && daysPastDue <= from + REMINDER_CATCH_UP_DAYS) return stage
  }
  return null
}

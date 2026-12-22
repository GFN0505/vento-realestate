import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { MANUAL_REMINDERS_MAX, REMINDER_HOURS_LAGOS } from '../payments/catalog'

/** The hour in Lagos (UTC+1, no daylight saving) at `now`, 0–23. */
export function lagosHour(now: Date = new Date()): number {
  // Made on call, not at import: a module-level formatter would ride into every bundle.
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now),
  )
}

/**
 * No reminders, automatic or manual, from 20:00 to 08:00 Lagos. The server decides; the web uses
 * the same rule only to say so up front.
 */
export function inQuietHours(now: Date = new Date()): boolean {
  const h = lagosHour(now)
  return h < REMINDER_HOURS_LAGOS.from || h >= REMINDER_HOURS_LAGOS.to
}

// Send reminder (Sales slice 7 plan §4, question 8): up to 50 buyers at a time, each previewed
// exactly as sent, at most one reminder per sale per Lagos day (manual and automatic together).
// Email only. Rides `finance` (payments writes the words and the record); Sales edit sends.

const subscriptionIds = z
  .array(id)
  .min(1, { message: 'Pick at least one buyer' })
  .max(MANUAL_REMINDERS_MAX, { message: `Pick up to ${MANUAL_REMINDERS_MAX} buyers at a time` })
  // The same sale twice is one reminder.
  .transform((ids) => [...new Set(ids)])

export const previewRemindersInput = z.strictObject({ subscriptionIds })
export type PreviewRemindersInput = z.input<typeof previewRemindersInput>

export const REMINDER_SKIPS = [
  'no_email',
  'reminded_today',
  /** Today's reminder failed and can't go again today (refused, or 3 attempts). */
  'failed_today',
  /** Finance paused reminders on the sale. Neutral on purpose: Sales never learns why. */
  'paused_by_finance',
  'not_overdue_or_due',
] as const
export type ReminderSkip = (typeof REMINDER_SKIPS)[number]

export const REMINDER_SKIP_LABELS: Readonly<Record<ReminderSkip, string>> = {
  no_email: 'No email on file',
  reminded_today: 'Reminded today already',
  failed_today: 'Today’s reminder couldn’t be sent',
  paused_by_finance: 'Paused by finance',
  not_overdue_or_due: 'Nothing overdue or due in the next 7 days',
}

export const reminderPreviewItem = z.object({
  subscriptionId: id,
  /** "SUB-0098". */
  number: z.string(),
  buyerName: z.string(),
  /** "t•••@example.com", never the address itself. */
  maskedEmail: z.string().nullable(),
  /** The email exactly as it would go; null when skipped. */
  subject: z.string().nullable(),
  lines: z.array(z.string()),
  skip: z.enum(REMINDER_SKIPS).nullable(),
  /** "Promised to pay on 20 Dec": a promise pauses automatic reminders only. */
  promiseOn: isoDate.nullable(),
})
export type ReminderPreviewItem = z.infer<typeof reminderPreviewItem>

export const reminderPreview = z.object({ items: z.array(reminderPreviewItem) })
export type ReminderPreview = z.infer<typeof reminderPreview>

export const sendRemindersInput = z.strictObject({
  subscriptionIds,
  /** A double tap or a retry sends nothing twice: the same key returns the first answer. */
  requestKey: z.uuid(),
})
export type SendRemindersInput = z.input<typeof sendRemindersInput>

export const sendRemindersOutput = z.object({
  sent: z.number().int().min(0),
  failed: z.number().int().min(0),
  /** Handed to the provider with no answer back: maybe sent, never sent again. */
  unknown: z.number().int().min(0),
  skipped: z.array(z.object({ subscriptionId: id, reason: z.enum(REMINDER_SKIPS) })),
})
export type SendRemindersOutput = z.infer<typeof sendRemindersOutput>

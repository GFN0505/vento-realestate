import { z } from 'zod'

// Automatic reminders (payments slice 4, Sales slice 7 plan §4): one switch per organization, off
// until someone with Finance edit and every company turns it on (Settings → Payment plans). A
// product setting, not statutory. Unavailable, like every reminder, while `finance` isn't.

export const paymentSettings = z.object({
  remindersOn: z.boolean(),
  /** Who last turned it on or off, and when; null until anyone has. */
  changedByName: z.string().nullable(),
  changedAt: z.iso.datetime().nullable(),
  /** "3 buyers have no email, so they won't get reminders." Active sales in the viewer's reach. */
  buyersWithoutEmail: z.number().int().min(0),
  /** Finance edit with every company: the switch is read-only otherwise. */
  canChange: z.boolean(),
})
export type PaymentSettings = z.infer<typeof paymentSettings>

export const setRemindersInput = z.strictObject({ on: z.boolean() })
export type SetRemindersInput = z.infer<typeof setRemindersInput>

export const REMINDER_SETTINGS_WORDS = {
  title: 'Automatic reminders',
  description:
    'Email buyers 3 days before a due date, on the day, and 7 and 30 days after while it’s unpaid.',
  confirmTitle: 'Turn on automatic reminders?',
  confirmBody: 'Buyers will see these balances. Check imported balances first.',
  confirmButton: 'Turn on reminders',
  turnedOn: 'Automatic reminders on',
  turnedOff: 'Automatic reminders off',
  noEmail: (n: number) =>
    n === 1
      ? '1 buyer has no email, so they won’t get reminders.'
      : `${n} buyers have no email, so they won’t get reminders.`,
} as const

import type { ReminderPreviewItem, ReminderSkip, SendRemindersOutput } from '@vento/shared'
import { plural } from './overdue-words'

/* Send reminder's words (plan §6, ux-writing: toasts past tense, under 8 words where they can). */

/** Each skip in plain words, as the toast says it after "1 skipped: ". */
const SKIP_SHORT: Readonly<Record<ReminderSkip, string>> = {
  no_email: 'no email on file',
  reminded_today: 'reminded today already',
  failed_today: 'today’s reminder couldn’t be sent',
  paused_by_finance: 'paused by finance',
  not_overdue_or_due: 'nothing overdue or due soon',
}

/**
 * "Send 2 reminders", "Send 1 reminder"; "Send reminders" when every one is skipped; in Lagos
 * quiet hours "Send 2 reminders (after 8am)".
 */
export function sendLabel(count: number, quiet = false): string {
  const label =
    count === 0 ? 'Send reminders' : count === 1 ? 'Send 1 reminder' : `Send ${count} reminders`
  return quiet ? `${label} (after 8am)` : label
}

/**
 * What the send did: "Reminder sent to Tunde Bakare", "Reminder sent to 2 buyers", "Sent to 1.
 * 1 skipped: no email on file.", and failures said plainly. A send handed to the provider with
 * no answer back counts as sent (it is never sent again, decision 0052).
 */
export function sentToast(
  out: SendRemindersOutput,
  items: readonly Pick<ReminderPreviewItem, 'subscriptionId' | 'buyerName'>[],
): { ok: boolean; text: string } {
  const sent = out.sent + out.unknown
  const skipped = out.skipped.length
  if (skipped === 0 && out.failed === 0) {
    if (sent === 1) {
      const only = items.length === 1 ? items[0]?.buyerName : null
      return { ok: true, text: only ? `Reminder sent to ${only}` : 'Reminder sent to 1 buyer' }
    }
    return { ok: true, text: `Reminder sent to ${plural(sent, 'buyer')}` }
  }
  const reasons = new Set(out.skipped.map((s) => s.reason))
  const [reason] = reasons
  const skipText =
    skipped === 0
      ? null
      : reasons.size === 1 && reason
        ? `${skipped} skipped: ${SKIP_SHORT[reason]}.`
        : `${skipped} skipped.`
  const failText = out.failed > 0 ? `${out.failed} couldn’t be sent. Try again later.` : null
  const head = sent > 0 ? `Sent to ${sent}.` : 'No reminders sent.'
  return { ok: sent > 0, text: [head, skipText, failText].filter(Boolean).join(' ') }
}

export const REMINDER_COPY = {
  title: 'Send reminder',
  intro: 'Each buyer gets this email from your company. Check it before you send.',
  promised: (buyerName: string, on: string) =>
    `${buyerName.trim().split(/\s+/)[0]} promised to pay on ${on}. This reminder will still go.`,
  quietHours: 'Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am.',
  nothingToSend: 'Nothing to send: every buyer here is skipped.',
  shareNote: 'Sharing isn’t recorded on the sale.',
  loadError: 'The preview couldn’t load. Check your connection and try again.',
} as const

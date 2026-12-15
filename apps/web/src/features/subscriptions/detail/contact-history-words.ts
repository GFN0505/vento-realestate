import { CALL_OUTCOME_LABELS, type ContactHistory } from '@vento/shared'
import { formatDayMonth } from '@/lib/format'

type Item = ContactHistory['items'][number]

/**
 * One line of the sale's Calls and reminders (plan §6): "Called · Promised to pay 20 Dec",
 * "Called · No answer", "Reminder emailed", and a reminder that didn't go said plainly.
 */
export function historyTitle(item: Item): string {
  if (item.kind === 'call') {
    const outcome = CALL_OUTCOME_LABELS[item.outcome]
    return item.promiseOn
      ? `Called · ${outcome} ${formatDayMonth(item.promiseOn)}`
      : `Called · ${outcome}`
  }
  switch (item.status) {
    case 'sent':
      return 'Reminder emailed'
    case 'sending':
      return 'Reminder sending'
    case 'failed':
      return 'Reminder couldn’t be sent'
    default:
      // Handed to the email provider with no answer back: maybe sent, never sent again.
      return 'Reminder may not have arrived'
  }
}

/** "Grace Umeh · 15 Dec", "automatic · 14 Dec". */
export function historyMeta(item: Item): string {
  if (item.kind === 'call') return `${item.loggedBy.name} · ${formatDayMonth(item.createdAt)}`
  const who = item.sentBy ? item.sentBy.name : 'automatic'
  return `${who} · ${formatDayMonth(item.sentOn)}`
}

export const HISTORY_COPY = {
  title: 'Calls and reminders',
  empty: 'No calls or reminders yet. Log a call after you speak to the buyer.',
  loadError: 'Calls and reminders couldn’t load.',
  promise: (on: string) => `Promised to pay on ${on}`,
  noteRemoved: 'Note removed',
  removeNote: 'Remove note',
  removeTitle: 'Remove this note?',
  removeBody:
    'The note is erased for good, for everyone. The call stays on the sale. Do this when the buyer asks, or when it holds something it shouldn’t.',
  removed: 'Note removed',
} as const

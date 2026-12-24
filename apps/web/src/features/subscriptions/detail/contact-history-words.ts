import { CALL_OUTCOME_LABELS, type ContactHistory } from '@vento/shared'
import { formatDayMonth } from '@vento/ui/lib/format'

type Item = ContactHistory['items'][number]

/**
 * One line of the sale's Calls and reminders (plan §6): "Called · Promised to pay 20 Dec",
 * "Called · No answer", "Reminder emailed", and a reminder that didn't go said plainly.
 */
export function historyTitle(item: Item): { text: string; date: string | null } {
  if (item.kind === 'call') {
    const text = `Called · ${CALL_OUTCOME_LABELS[item.outcome]}`
    // The date is kept whole on one line ("15 Dec", never "15 / Dec").
    return { text, date: item.promiseOn ? formatDayMonth(item.promiseOn) : null }
  }
  return { text: reminderTitle(item.status), date: null }
}

function reminderTitle(status: Extract<Item, { kind: 'reminder' }>['status']): string {
  switch (status) {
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
  withheld: 'A note is on this call (only the sales team can read it)',
  removeNote: 'Remove note',
  removeTitle: 'Remove this note?',
  removeBody:
    'The note is erased for good, for everyone. The call stays on the sale. Do this when the buyer asks, or when it holds something it shouldn’t.',
  removed: 'Note removed',
} as const

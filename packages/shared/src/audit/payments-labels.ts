import { dueDateText } from '../payments/words'

// Payments audit events in plain words (plan §6). Plan template events target the template
// (`{ type: 'plan_template', label: '24 months' }`). Without a label (Activity) the sentence stops.

type Event = {
  targetLabel: string | null
  metadata: Readonly<Record<string, unknown>> | null
}

const on = (words: string, e: Event): string =>
  e.targetLabel ? `${words} · ${e.targetLabel}` : words

/** "Imported paid to date for 186 sales" (counts only). */
function openingWords(words: string, e: Event): string {
  const n = e.metadata?.count
  if (typeof n !== 'number') return words
  return `${words} for ${n === 1 ? '1 sale' : `${n.toLocaleString('en-NG')} sales`}`
}

/** "… · 12 months from 1 Feb 2027" from `months` and `nextDueOn` (or `firstDueOn`). */
function rescheduleWords(words: string, e: Event): string {
  const m = e.metadata
  const months = m?.months
  const from = typeof m?.nextDueOn === 'string' ? m.nextDueOn : m?.firstDueOn
  if (typeof months !== 'number' || typeof from !== 'string') return words
  return `${words} · ${months} ${months === 1 ? 'month' : 'months'} from ${dueDateText(from)}`
}

/** "Aisha Bello, Olumide Bankole" from the approvals metadata, in step order. */
function approverNames(value: unknown): string | null {
  if (!Array.isArray(value)) return null
  const names = value
    .filter((a): a is { name: string; position: number } =>
      Boolean(a && typeof a === 'object' && typeof (a as { name?: unknown }).name === 'string'),
    )
    .sort((a, b) => a.position - b.position)
    .map((a) => a.name)
  return names.length ? names.join(', ') : null
}

export const paymentsWhat = {
  templateCreated: (e: Event) => on('Added a payment plan', e),
  templateUpdated: (e: Event) => on('Changed a payment plan', e),
  templateRetired: (e: Event) => on('Retired a payment plan', e),
  templateRestored: (e: Event) => on('Restored a payment plan', e),
  templateDeleted: (e: Event) => on('Deleted a payment plan', e),
  templateDefaultSet: (e: Event) => on('Made a payment plan the default', e),
  templateDefaultCleared: (e: Event) => on('Another payment plan became the default', e),
  scheduleCreated: (e: Event) => on('Made the payment schedule', e),
  scheduleVoided: (e: Event) =>
    on(
      e.metadata?.reason === 'rescheduled'
        ? 'Replaced the unpaid rows with a new schedule'
        : 'Voided the payment schedule',
      e,
    ),
  /** "Asked to reschedule · 12 months from 1 Feb 2027". */
  rescheduleRequested: (e: Event) => on(rescheduleWords('Asked to reschedule', e), e),
  /** "Payment plan rescheduled · 12 months from 1 Feb 2027 · approved by Aisha Bello". */
  rescheduled: (e: Event) => {
    const words = rescheduleWords('Payment plan rescheduled', e)
    const names = approverNames(e.metadata?.approvedBy)
    return on(names ? `${words} · approved by ${names}` : words, e)
  },
  depositMoved: (e: Event) => on('Moved the deposit date', e),
  accountCreated: (e: Event) => on('Added a bank account', e),
  /** "Changed a bank account · approved by Olumide Bankole" once the Owner approved it (B7). */
  accountUpdated: (e: Event) => {
    const names = approverNames(e.metadata?.approvedBy)
    return on(names ? `Changed a bank account · approved by ${names}` : 'Changed a bank account', e)
  },
  accountChangeRequested: (e: Event) => on('Asked to change the bank details buyers see', e),
  accountArchived: (e: Event) => on('Archived a bank account', e),
  accountRestored: (e: Event) => on('Restored a bank account', e),
  receiptRecorded: (e: Event) => on('Recorded a receipt', e),
  receiptHeld: (e: Event) => on('Held a cash receipt for AML review', e),
  receiptCleared: (e: Event) =>
    on(
      e.metadata?.noOtherClearer === true
        ? 'Cleared held cash (no one else could)'
        : 'Cleared held cash',
      e,
    ),
  receiptDuplicate: (e: Event) => on('Recorded a receipt with the same reference anyway', e),
  receiptReversed: (e: Event) => on('Reversed a receipt', e),
  receiptEmailed: (e: Event) => on('Emailed a receipt', e),
  /** "Emailed a statement of account · SUB-0098" or "Downloaded …". */
  statementIssued: (e: Event) =>
    on(
      e.metadata?.delivery === 'email'
        ? 'Emailed a statement of account'
        : 'Downloaded a statement of account',
      e,
    ),
  /** "New schedule not emailed: the buyer has no email · SUB-0098" (automatic, Sales slice 8). */
  statementNotIssued: (e: Event) =>
    on(
      e.metadata?.outcome === 'no_email'
        ? 'New schedule not emailed: the buyer has no email'
        : 'New schedule not emailed: the send failed',
      e,
    ),
  /** "Sent a payment reminder · SUB-0098" (automatic). */
  reminderSent: (e: Event) => on('Sent a payment reminder', e),
  openingImported: (e: Event) => on(openingWords('Imported paid to date', e), e),
  openingUndone: (e: Event) => on(openingWords('Removed imported paid to date', e), e),
}

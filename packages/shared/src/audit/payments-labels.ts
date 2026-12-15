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

export const paymentsWhat = {
  templateCreated: (e: Event) => on('Added a payment plan', e),
  templateUpdated: (e: Event) => on('Changed a payment plan', e),
  templateRetired: (e: Event) => on('Retired a payment plan', e),
  templateRestored: (e: Event) => on('Restored a payment plan', e),
  templateDeleted: (e: Event) => on('Deleted a payment plan', e),
  templateDefaultSet: (e: Event) => on('Made a payment plan the default', e),
  templateDefaultCleared: (e: Event) => on('Another payment plan became the default', e),
  scheduleCreated: (e: Event) => on('Made the payment schedule', e),
  scheduleVoided: (e: Event) => on('Voided the payment schedule', e),
  depositMoved: (e: Event) => on('Moved the deposit date', e),
  accountCreated: (e: Event) => on('Added a bank account', e),
  accountUpdated: (e: Event) => on('Changed a bank account', e),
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
  /** "Sent a payment reminder · SUB-0098" (automatic). */
  reminderSent: (e: Event) => on('Sent a payment reminder', e),
  /** "Sent payment reminders to 12 buyers". */
  manualRemindersSent: (e: Event) => {
    const n = e.metadata?.count
    if (typeof n !== 'number') return 'Sent payment reminders'
    return n === 1 ? 'Sent a payment reminder to 1 buyer' : `Sent payment reminders to ${n} buyers`
  },
  openingImported: (e: Event) => on(openingWords('Imported paid to date', e), e),
  openingUndone: (e: Event) => on(openingWords('Removed imported paid to date', e), e),
}

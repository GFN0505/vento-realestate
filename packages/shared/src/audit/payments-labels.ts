// Payments audit events in plain words (plan §6). Plan template events target the template
// (`{ type: 'plan_template', label: '24 months' }`). Without a label (Activity) the sentence stops.

type Event = {
  targetLabel: string | null
  metadata: Readonly<Record<string, unknown>> | null
}

const on = (words: string, e: Event): string =>
  e.targetLabel ? `${words} · ${e.targetLabel}` : words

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
}

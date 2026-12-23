import { RESCHEDULE_WORDS } from '@vento/shared'
import { type RenderedEmail, renderEmail } from './layout'

// To whoever asked for a reschedule, when its buyer wasn't emailed the new schedule on approval
// (Sales slice 8 plan §5, spec *Buyer notice*): the send failed, or the buyer has no email. A
// staff email (decision 0022), so it carries the product's layout; it names the buyer by first
// name only and says what to do next, never why a send failed.

export type NotEmailedReason = 'failed' | 'no_email'

export function rescheduleNotEmailedEmail(p: {
  reason: NotEmailedReason
  callName: string
  /** "SUB-0098". */
  subscriptionRef: string
  url: string
}): RenderedEmail {
  const said =
    p.reason === 'failed'
      ? RESCHEDULE_WORDS.delivery.notEmailed(p.callName)
      : RESCHEDULE_WORDS.delivery.noEmail(p.callName)
  const subject =
    p.reason === 'failed'
      ? `${p.subscriptionRef}: new schedule not emailed to ${p.callName}`
      : `${p.subscriptionRef}: ${p.callName} has no email`
  return renderEmail(subject, `New schedule for ${p.subscriptionRef} approved`, [
    { kind: 'p', text: said },
    { kind: 'button', label: 'Open the sale', url: p.url },
  ])
}

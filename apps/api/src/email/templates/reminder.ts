import { type ReminderFacts, type ReminderMessage, reminderMessage } from '@vento/shared'
import { buyerEmail, companyFooter } from './buyer-layout'
import type { RenderedEmail } from './layout'

// The reminder email to the buyer (payments slice 4, Sales slice 7 plan §5): the words from the
// shared `reminderMessage` (the preview shows the same), in the developer's branding, from the
// company's name, no Vento Real Estate mark (decision 0045). It may ask for a reply only when
// replies reach the developer (its brand's email is the reply-to). Never a word about a payment
// under review (tipping-off): held cash already counts as paid on its rows.

export type ReminderEmailInput = {
  facts: ReminderFacts
  buyerName: string
  buyerKind: 'individual' | 'company'
  organizationName: string
  /** The day the reminder was sent (Lagos). */
  sentOn: string
  /** The sale's card payment link, read when the email is drawn (never stored with the facts). */
  payUrl?: string
  brand: {
    primary: string
    onPrimary: string
    contact: { phone: string | null; email: string | null; address: string | null } | null
  }
}

/** The words, as the preview shows them. */
export function reminderWords(r: ReminderEmailInput): ReminderMessage {
  return reminderMessage(
    {
      facts: r.facts,
      buyerName: r.buyerName,
      buyerKind: r.buyerKind,
      organizationName: r.organizationName,
      replies: Boolean(r.brand.contact?.email),
      ...(r.payUrl && { payUrl: r.payUrl }),
    },
    r.sentOn,
  )
}

export function reminderEmail(r: ReminderEmailInput): RenderedEmail {
  const { subject, lines } = reminderWords(r)
  return buyerEmail({
    subject,
    organizationName: r.organizationName,
    brand: r.brand,
    heading: r.facts.overdue
      ? `Payment reminder · ${r.facts.subscriptionNumber}`
      : `Payment due · ${r.facts.subscriptionNumber}`,
    lines,
    footer: companyFooter(r.facts.companyName, r.brand.contact),
    // Finance slice 12 (decision 0090): the sale's card payment link, when the reminder has one.
    ...(r.facts.payLink && r.payUrl && { action: { label: 'Pay now', url: r.payUrl } }),
  })
}

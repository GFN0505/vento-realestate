import { type NotSeenReason, TRANSFER_NOTICE_WORDS as W } from '@vento/shared'
import { buyerEmail, companyFooter } from './buyer-layout'
import { type RenderedEmail, renderEmail } from './layout'

// Three ways to get paid B3 (plan §4 "Telling Finance", "Not in the bank"): the two emails a
// transfer notice sends. To Finance, in the product's own layout, naming the sale and never the
// buyer; to the buyer, in the developer's branding (decision 0045), with the fixed words of
// Finance's reason (never Finance's own note).

export function transferToCheckEmail(p: {
  organizationName: string
  companyName: string
  /** "SUB-0142". */
  sale: string
  /** "Unit B12, Lekki Gardens Phase 2". */
  unit: string
  /** "₦2,479,167.00". */
  amount: string
  sentOn: string
  url: string
}): RenderedEmail {
  return renderEmail(W.financeSubject(p.organizationName, p.sale), W.financeHeading, [
    { kind: 'p', text: W.finance(p.sale, p.unit, p.amount, p.companyName, p.sentOn) },
    { kind: 'p', text: W.financeNext },
    { kind: 'button', label: W.financeButton, url: p.url },
    {
      kind: 'small',
      text: `You're getting this because you record receipts for ${p.companyName}. A buyer's word never confirms a payment: only the bank account does.`,
    },
  ])
}

export function transferNotSeenEmail(p: {
  organizationName: string
  companyName: string
  /** "Adaeze": the greeting's name. */
  first: string
  amount: string
  sentOn: string
  reason: NotSeenReason
  brand: {
    primary: string
    onPrimary: string
    contact: { phone: string | null; email: string | null; address: string | null } | null
  }
}): RenderedEmail {
  return buyerEmail({
    subject: W.notSeenSubject(p.organizationName, p.companyName),
    organizationName: p.organizationName,
    brand: p.brand,
    heading: W.notSeenHeading,
    lines: [
      W.notSeen(p.first, p.companyName, p.amount, p.sentOn),
      W.notSeenReason(p.reason),
      W.notSeenNext(p.companyName),
      'We will never ask you to pay into a new account by email.',
    ],
    footer: companyFooter(p.companyName, p.brand.contact),
  })
}

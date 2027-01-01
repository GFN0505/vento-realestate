import {
  bankFirstPayLines,
  LETTER_PAYMENTS_MISSING,
  PAYSTACK_PROCESSOR_NOTICE_LINE,
  RESCHEDULE_WORDS,
  type RescheduleTotals,
  type StatementSnapshot,
  virtualPayLine,
} from '@vento/shared'
import { buyerEmail, companyFooter } from './buyer-layout'
import type { RenderedEmail } from './layout'

// The new-schedule email to the buyer once a reschedule is approved (Sales slice 8 plan §5, spec
// *Buyer notice* and *UI copy*): from the company's name, in the developer's branding, no Vento
// Real Estate mark (decision 0045), with the statement of account attached. The figures are the
// approved reschedule's; the account and narration are the statement's (the plan's currency, so
// a pound plan is told to pay by foreign transfer to the pound account). Nothing about a payment
// under review (tipping-off): it never names a receipt, a hold or a reason.

const W = RESCHEDULE_WORDS.email

export type NewScheduleTotals = Pick<
  RescheduleTotals,
  'balance' | 'months' | 'regular' | 'firstDueOn' | 'last' | 'lastDueOn'
>

export type NewScheduleEmailInput = {
  statement: StatementSnapshot
  totals: NewScheduleTotals
  /** "Tunde" for a person, the full name for a company buyer. */
  callName: string
}

/**
 * "Pay ₦2,450,000.00 to Zenith Bank 1012345678 (…). Payment reference: SUB0098Y." (B1, decision
 * 0091: the bank account first, then the buyer's own account), or the foreign-transfer form.
 */
function payLines(s: StatementSnapshot): string[] {
  const p = s.paymentInstructions
  if (!p.reference) return [payLine(s)]
  return bankFirstPayLines({
    bank: p.accounts.find((a) => a.kind !== 'virtual') ?? null,
    own: p.accounts.find((a) => a.kind === 'virtual') ?? null,
    currency: s.currency,
    amount: p.amountToSend ?? null,
    reference: p.reference,
    missing: LETTER_PAYMENTS_MISSING,
  })
}

/** A statement drawn before B1: "Pay to Zenith Bank 1012345678 (…), narration SUB-0098." */
function payLine(s: StatementSnapshot): string {
  const [a] = s.paymentInstructions.accounts
  if (!a) return LETTER_PAYMENTS_MISSING
  // The buyer's own account (decision 0088), with the processor notice (plan §13 Q1).
  if (a.kind === 'virtual') return `${virtualPayLine(a)} ${PAYSTACK_PROCESSOR_NOTICE_LINE}`
  const ref = s.subscriptionNumber
  return s.currency === 'NGN'
    ? W.payTo(a.bankName, a.accountNumber, a.accountName, ref)
    : W.payForeign(a.bankName, s.currency, a.accountNumber, a.accountName, ref)
}

export function newScheduleSubject(s: StatementSnapshot): string {
  return W.subject(s.company.organizationName, s.unit.number)
}

export function newScheduleEmail({
  statement: s,
  totals: t,
  callName,
}: NewScheduleEmailInput): RenderedEmail {
  const subject = newScheduleSubject(s)
  const lines = [
    W.intro(callName, t, s.currency, s.unit.number, s.project.name),
    // `W.unchanged` for every buyer, naira and diaspora alike: an open owner question (the spec's
    // diaspora row leaves it out). To drop it for diaspora buyers, remove it from this one line.
    [W.lastPayment(t.last, s.currency, t.lastDueOn), W.unchanged].join(' '),
    ...payLines(s),
    W.attached,
    W.footer,
  ]
  return buyerEmail({
    subject,
    organizationName: s.company.organizationName,
    brand: s.brand,
    heading: `New payment schedule · ${s.subscriptionNumber}`,
    lines,
    footer: companyFooter(s.company.name, s.brand.contact),
  })
}

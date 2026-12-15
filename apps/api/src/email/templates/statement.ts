import { dueDateText, moneyText, type StatementSnapshot } from '@vento/shared'
import { buyerEmail, companyFooter } from './buyer-layout'
import type { RenderedEmail } from './layout'

// The statement of account email to the buyer (Sales slice 7 plan §5): in the developer's
// branding, from the company's name, with no Vento mark (decision 0045). The first line is the
// balance as at today; what is overdue follows; the PDF is attached. Only this sale's facts, and
// never a word about money under review (tipping-off): held cash is simply part of "received".

/** "Adeyemi Homes: statement of account for Unit C-09". */
export function statementSubject(s: StatementSnapshot): string {
  return `${s.company.organizationName}: statement of account for Unit ${s.unit.number}`
}

export function statementEmail(s: StatementSnapshot): RenderedEmail {
  const subject = statementSubject(s)
  const first = s.buyer.name.split(' ')[0] ?? s.buyer.name
  const money = (v: string) => moneyText(v, s.currency)
  const t = s.summary
  const overdue = t.overdue
    ? `${money(t.overdue.amount)} is overdue, since ${dueDateText(t.overdue.since)}.`
    : null
  const next = t.nextDue
    ? `Next payment: ${money(t.nextDue.amount)} on ${dueDateText(t.nextDue.dueOn)}.`
    : null
  const lines = [
    `Hello ${first}, here is your statement of account for Unit ${s.unit.number}, ${s.project.name}, as at ${dueDateText(s.asAt)}.`,
    `Received: ${money(t.received)}. Balance: ${money(t.balance)}.`,
    overdue,
    next,
    'The full statement is attached.',
    // Only when replies reach the developer (its brand's email is the reply-to).
    s.brand.contact?.email ? 'If anything doesn’t match your records, reply to this email.' : null,
    'We will never ask you to pay into a new account by email.',
  ].filter((l): l is string => l !== null)
  return buyerEmail({
    subject,
    organizationName: s.company.organizationName,
    brand: s.brand,
    heading: `Statement of account · ${s.subscriptionNumber}`,
    lines,
    footer: companyFooter(s.company.name, s.brand.contact),
  })
}

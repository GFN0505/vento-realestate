import { dueDateText, moneyText, type StatementSnapshot } from '@vento/shared'
import { escapeHtml } from '../escape'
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
  const contact = s.brand.contact
  const footer = [
    s.company.name,
    contact?.phone ?? null,
    contact?.email ?? null,
    contact?.address ?? null,
  ].filter((x): x is string => Boolean(x))
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f6fa;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6fa;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;border:1px solid #e5e7eb">
<tr><td style="padding:20px 32px;background:${s.brand.primary};color:${s.brand.onPrimary};border-radius:10px 10px 0 0;font-weight:600;font-size:18px">${escapeHtml(s.company.organizationName)}</td></tr>
<tr><td style="padding:32px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">Statement of account · ${escapeHtml(s.subscriptionNumber)}</h1>
${lines.map((l) => `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(l)}</p>`).join('\n')}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:18px;color:#6b7280">${footer.map(escapeHtml).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`
  const text = [...lines, '', footer.join(' · ')].join('\n')
  return { subject, html, text }
}

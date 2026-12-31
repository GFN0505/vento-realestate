import { dueDateText, moneyText } from '@vento/shared'
import { paidThroughPaystackDay, type ReceiptSnapshot } from '@/modules/payments/receipt-snapshot'
import { escapeHtml } from '../escape'
import type { RenderedEmail } from './layout'

// The receipt email to the buyer (payments plan §7, spec *UI copy*): in the developer's branding,
// from the company's name, with no Vento mark (decision 0045). The first line is the amount and
// the date; the balance and next instalment follow; the PDF is attached. Only this receipt's
// facts: no other buyer's data, no links in.

/** "Vento Homes: receipt RCT-0031 for Unit A-14". */
export function receiptSubject(s: ReceiptSnapshot): string {
  return `${s.company.organizationName}: receipt ${s.number} for Unit ${s.unit.number}`
}

export function receiptEmail(s: ReceiptSnapshot): RenderedEmail {
  const subject = receiptSubject(s)
  const first = s.buyer.name.split(' ')[0] ?? s.buyer.name
  const money = (v: string) => moneyText(v, s.currency)
  const next = s.after.nextDue
    ? ` Next instalment: ${money(s.after.nextDue.amount)} on ${dueDateText(s.after.nextDue.dueOn)}.`
    : ''
  // Dated later than Paystack was paid (a locked month, the books' start): when they really paid.
  const paidOn = paidThroughPaystackDay(s)
  const paid = paidOn ? ` You paid on ${dueDateText(paidOn)} through Paystack.` : ''
  const lines = [
    `Thank you, ${first}. We received ${money(s.amount)} on ${dueDateText(s.receivedOn)} for Unit ${s.unit.number}, ${s.project.name}.${paid}`,
    `Balance: ${money(s.after.balance)}.${next}`,
    'Your receipt is attached.',
    // Replies reach the developer only when its brand has an email (reply-to); else no promise.
    ...(s.brand.contact?.email ? ['If you have any questions, reply to this email.'] : []),
  ]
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
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">Receipt ${escapeHtml(s.number)}</h1>
${lines.map((l) => `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(l)}</p>`).join('\n')}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:18px;color:#6b7280">${footer.map(escapeHtml).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`
  const text = [...lines, '', footer.join(' · ')].join('\n')
  return { subject, html, text }
}

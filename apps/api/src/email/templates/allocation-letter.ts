import { type AllocationLetterSnapshot, Decimal, dueDateText, moneyText } from '@vento/shared'
import { escapeHtml } from '../escape'
import type { RenderedEmail } from './layout'

// The allocation letter email to the buyer (slice 6 plan §5, EmailReceipt layout): in the
// developer's branding, from the company's name, with no Vento mark (decision 0045). The first
// line is the allocation and what's been paid; the letter is attached. Only what the letter says.

/** "Vento Homes: your allocation letter for Unit A-14, Victoria Gardens Phase 2". */
export function allocationSubject(s: AllocationLetterSnapshot): string {
  return `${s.company.organizationName}: your allocation letter for Unit ${s.unit.number}, ${s.project.name}`
}

export function allocationLetterEmail(s: AllocationLetterSnapshot): RenderedEmail {
  const subject = allocationSubject(s)
  const m = s.money
  const first = s.buyer.name.split(' ')[0] ?? s.buyer.name
  const lines = [
    `Dear ${first},`,
    `Unit ${s.unit.number} is allocated to you. You've paid ${moneyText(m.cleared, m.currency)} of ${moneyText(m.contractTotal, m.currency)} (${m.clearedPercentPaid}%).`,
    ...(new Decimal(m.held).greaterThan(0)
      ? [`${moneyText(m.held, m.currency)} more is received, its receipt to follow.`]
      : []),
    ...(m.nextDue
      ? [
          `Your next instalment of ${moneyText(m.nextDue.amount, m.currency)} is due on ${dueDateText(m.nextDue.dueOn)}.`,
        ]
      : []),
    `Your allocation letter (${s.number}) is attached.`,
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
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">Your allocation letter</h1>
${lines.map((l) => `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(l)}</p>`).join('\n')}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:18px;color:#6b7280">${footer.map(escapeHtml).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`
  const text = [...lines, '', footer.join(' · ')].join('\n')
  return { subject, html, text }
}

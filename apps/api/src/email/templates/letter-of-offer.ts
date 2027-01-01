import {
  dueDateText,
  LETTER_PAYMENTS_MISSING,
  type LetterOfOfferSnapshot,
  moneyText,
  paymentReferenceLine,
} from '@vento/shared'
import { escapeHtml } from '../escape'
import type { RenderedEmail } from './layout'

// The letter of offer email to the buyer (slice 3 plan §4): in the developer's branding, from the
// company's name, with no Vento mark (decision 0045). The first line is the deposit and its date;
// the letter is attached. Only what the letter itself says: no other buyer's data, no links in.

/** "Vento Homes: your letter of offer for Unit A-14, Victoria Gardens Phase 2". */
export function letterSubject(s: LetterOfOfferSnapshot): string {
  return `${s.company.organizationName}: your letter of offer for Unit ${s.unit.number}, ${s.project.name}`
}

export function letterOfOfferEmail(s: LetterOfOfferSnapshot): RenderedEmail {
  const subject = letterSubject(s)
  const first = s.buyer.name.split(' ')[0] ?? s.buyer.name
  const deposit = moneyText(s.deposit.amount, s.price.currency)
  const lines = [
    `Dear ${first},`,
    `Your deposit of ${deposit} is due by ${dueDateText(s.deposit.dueOn)}.`,
    `Thank you for choosing Unit ${s.unit.number} at ${s.project.name}. Your letter of offer (${s.number}) is attached, with the payment schedule.`,
    s.paymentInstructions.missing
      ? LETTER_PAYMENTS_MISSING
      : s.paymentInstructions.reference
        ? paymentReferenceLine(s.paymentInstructions.reference)
        : // A letter issued before B1 (decision 0091) is emailed in its own words.
          `Use ${s.subscriptionNumber} as the narration when you pay.`,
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
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">Your letter of offer</h1>
${lines.map((l) => `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(l)}</p>`).join('\n')}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:18px;color:#6b7280">${footer.map(escapeHtml).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`
  const text = [...lines, '', footer.join(' · ')].join('\n')
  return { subject, html, text }
}

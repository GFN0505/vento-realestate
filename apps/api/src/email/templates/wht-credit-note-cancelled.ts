import {
  type CreditNoteSnapshot,
  creditNoteCancelledSubject,
  dueDateText,
  moneyText,
} from '@vento/shared'
import { escapeHtml } from '../escape'
import type { RenderedEmail } from './layout'

// A vendor's emailed WHT credit notes are cancelled (Finance slice 10 PR 4, decision 0086): the
// remittance they record was reversed. Short, in the developer's branding, from the company's
// name, with no Vento mark (decision 0045), no attachment and no link: the notes' own facts and
// the day. Never a TIN.

/** The cancelled notes of one vendor in one remittance, in number order (at least one). */
export function whtCreditNoteCancelledEmail(
  notes: readonly CreditNoteSnapshot[],
  cancelledOn: string,
): RenderedEmail {
  const [s] = notes
  if (!s) throw new Error('A cancellation email needs a note')
  const numbers = notes.map((n) => n.number)
  const subject = creditNoteCancelledSubject(s.company.name, numbers)
  const many = notes.length > 1
  const lines = [
    `Dear ${s.vendor.name},`,
    many
      ? `The withholding tax credit notes we sent you for ${s.period.label} are cancelled from ${dueDateText(cancelledOn)}. The remittance they record was reversed in our books.`
      : `The withholding tax credit note ${s.number} we sent you for ${s.period.label} is cancelled from ${dueDateText(cancelledOn)}. The remittance it records was reversed in our books.`,
    ...notes.map((n) => `${n.number}: ${moneyText(n.totalWht, 'NGN')}, cancelled`),
    `Please don’t use ${many ? 'them' : 'it'} for your tax records. If the tax is remitted again, you’ll get a new credit note.`,
    ...(s.brand.contact?.email ? ['If you have any questions, reply to this email.'] : []),
  ]
  const contact = s.brand.contact
  const footer = [
    s.company.name,
    contact?.phone ?? null,
    contact?.email ?? null,
    contact?.address ?? null,
  ].filter((x): x is string => Boolean(x))
  const heading = many
    ? 'Withholding tax credit notes cancelled'
    : `Withholding tax credit note ${s.number} cancelled`
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f6fa;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6fa;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;border:1px solid #e5e7eb">
<tr><td style="padding:20px 32px;background:${escapeHtml(s.brand.primary)};color:${escapeHtml(s.brand.onPrimary)};border-radius:10px 10px 0 0;font-weight:600;font-size:18px">${escapeHtml(s.company.name)}</td></tr>
<tr><td style="padding:32px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">${escapeHtml(heading)}</h1>
${lines.map((l) => `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(l)}</p>`).join('\n')}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:18px;color:#6b7280">${footer.map(escapeHtml).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`
  const text = [...lines, '', footer.join(' · ')].join('\n')
  return { subject, html, text }
}

import { escapeHtml } from '../escape'
import type { RenderedEmail } from './layout'

// The developer-branded email to a buyer (decision 0045): the organization's name in the brand's
// band, the message's lines, and the company's contact details in the footer. No Vento Real Estate
// mark. Statements and reminders share it, so they look alike in the buyer's inbox.

export type BuyerEmailParts = {
  subject: string
  /** The band: the developer's name ("Adeyemi Homes"). */
  organizationName: string
  brand: { primary: string; onPrimary: string }
  heading: string
  lines: readonly string[]
  /** The company's name, then its phone, email and address when set. */
  footer: readonly string[]
  /** One button under the lines (a reminder's Pay now); its address is in the lines too. */
  action?: { label: string; url: string }
}

export function buyerEmail(p: BuyerEmailParts): RenderedEmail {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(p.subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f6fa;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6fa;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;border:1px solid #e5e7eb">
<tr><td style="padding:20px 32px;background:${p.brand.primary};color:${p.brand.onPrimary};border-radius:10px 10px 0 0;font-weight:600;font-size:18px">${escapeHtml(p.organizationName)}</td></tr>
<tr><td style="padding:32px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">${escapeHtml(p.heading)}</h1>
${p.lines.map((l) => `<p style="margin:0 0 16px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(l)}</p>`).join('\n')}
${p.action ? `<p style="margin:8px 0 0"><a href="${escapeHtml(p.action.url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${p.brand.primary};color:${p.brand.onPrimary};font-weight:600;font-size:15px;text-decoration:none">${escapeHtml(p.action.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;line-height:18px;color:#6b7280">${p.footer.map(escapeHtml).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`
  const text = [...p.lines, '', p.footer.join(' · ')].join('\n')
  return { subject: p.subject, html, text }
}

/** The company's name and its contact details, as the footer prints them. */
export function companyFooter(
  companyName: string,
  contact: { phone: string | null; email: string | null; address: string | null } | null,
): string[] {
  return [
    companyName,
    contact?.phone ?? null,
    contact?.email ?? null,
    contact?.address ?? null,
  ].filter((x): x is string => Boolean(x))
}

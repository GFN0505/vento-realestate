import {
  type Currency,
  NOTICE_REFERENCE_FIELD_MAX,
  type SentField,
  TRANSFER_NOTICE_WORDS as T,
} from '@vento/shared'
import { html, raw } from 'hono/html'

// "I've sent it" on the payment page (three ways to get paid B3, plan §4, §10): under the bank
// details, a <details> holding a plain form (amount pre-filled with the amount to send, the day,
// an optional bank reference, and the set of bank details drawn, hidden), so it works with no
// script. After a press the page thanks the buyer, in a box with what they've told us and
// Finance hasn't checked yet, which the redirect's #sent-status scrolls into view. Never "paid",
// and nothing about the buyer: only the amounts and days typed on this link's sale.

export type SentView = {
  action: string
  /** The set of bank details this page drew (`payment_page_accounts.id`). */
  shownId: string
  company: string
  currency: Currency
  /** "₦", "$": the amount label's sign. */
  symbol: string
  /** What the fields hold: the amount to send and today, or what was typed when refused. */
  amount: string
  sentOn: string
  bankReference: string
  /** The date field's bounds: 30 days back to today (Lagos). */
  min: string
  max: string
  error: { field: SentField; message: string } | null
  /** The thank-you after a press (`?sent=1`). */
  thanks: string | null
  /** "You told us about ₦2,479,167.00 on 30 Dec 2026.", oldest first. */
  told: string[]
  /** The sale already has 5 notices waiting. */
  full: string | null
}

const FIELD_IDS: Record<SentField, string> = {
  amount: 'sent-amount',
  sentOn: 'sent-on',
  bankReference: 'sent-reference',
}

/** The field's error first in aria-describedby (read before the hint), then its hint. */
function field(s: SentView, f: SentField, hint?: string) {
  const bad = s.error?.field === f
  const ids = [bad ? `${FIELD_IDS[f]}-error` : null, hint ?? null].filter(Boolean).join(' ')
  return {
    invalid: bad ? raw(' aria-invalid="true" autofocus') : '',
    describedBy: ids ? raw(` aria-describedby="${ids}"`) : '',
    error: bad
      ? html`<p class="error" id="${FIELD_IDS[f]}-error" role="alert">${s.error?.message}</p>`
      : '',
  }
}

/** The thank-you and the waiting list, one box; the redirect lands here. */
function toldBox(s: SentView) {
  if (!s.thanks && s.told.length === 0) return ''
  const thanks = s.thanks ? html`<p class="thanks">${s.thanks}</p>` : ''
  const list = s.told.length
    ? html`<h3>${T.toldHeading(s.company)}</h3><ul>${s.told.map((t) => html`<li>${t}</li>`)}</ul>`
    : ''
  return html`<div class="notice told" id="sent-status" role="status" tabindex="-1">${thanks}${list}</div>`
}

export function sentSection(s: SentView) {
  const a = field(s, 'amount')
  const d = field(s, 'sentOn')
  const r = field(s, 'bankReference', 'sent-reference-hint')
  // The cap of 5 is the whole form's refusal, above the fields, focused so a phone shows it.
  const full = s.full
    ? html`<p class="error" id="sent-full" role="alert" tabindex="-1" autofocus>${s.full}</p>`
    : ''
  const open = s.error || s.full ? raw(' open') : ''
  const summary = s.told.length > 0 ? T.sentAnother : T.sentSummary
  return html`${toldBox(s)}<details id="sent"${open}><summary>${summary}</summary>
<form method="post" action="${s.action}" id="sentform" novalidate>${full}<p class="note">${T.sentIntro}</p>
<input type="hidden" name="shown" value="${s.shownId}">
<label for="sent-amount">${T.amountLabel(s.symbol)}</label>
<input id="sent-amount" name="amount" inputmode="decimal" autocomplete="off" value="${s.amount}" data-currency="${s.currency}"${a.describedBy}${a.invalid}>${a.error}
<label for="sent-on" class="gap">${T.dateLabel}</label>
<input id="sent-on" name="sentOn" type="date" min="${s.min}" max="${s.max}" value="${s.sentOn}"${d.describedBy}${d.invalid}>${d.error}
<label for="sent-reference" class="gap">${T.referenceLabel}</label>
<input id="sent-reference" name="bankReference" maxlength="${NOTICE_REFERENCE_FIELD_MAX}" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off" value="${s.bankReference}"${r.describedBy}${r.invalid}>${r.error}<p class="hint" id="sent-reference-hint">${T.referenceHint}</p>
<button type="submit" class="pay" id="sent-button">${T.sentButton}</button>
<p class="hint kept">${T.kept(s.company)}</p>
</form></details>`
}

/** The section's own rules, added to the bank page's style sheet. */
export const SENT_CSS = `.told{border-color:var(--rule);background:var(--ref);scroll-margin-top:16px}.told:focus{outline:2px solid var(--rule);outline-offset:2px}.told .thanks{margin:0 0 8px}.told h3{margin:8px 0 4px}.told ul{list-style:none;margin:0;padding:0}.told li{margin:4px 0}#sent form .note{margin:0 0 12px}label.gap{margin-top:12px}.kept{margin-top:12px}#sent-full{margin:0 0 12px;padding:8px 12px;border-radius:8px;background:var(--warn-bg);scroll-margin-top:16px;outline-offset:2px}`

/**
 * With a script: the amount regroups on blur ("2479167" → "2,479,167.00", the sale's sign kept
 * off), and Confirm says "Sending…" once pressed, back on pageshow (the Back button). ES5.
 */
export const SENT_SCRIPT = `(function(){var f=document.getElementById('sent-amount'),b=document.getElementById('sent-button'),form=document.getElementById('sentform');
if(f){f.addEventListener('blur',function(){var v=String(f.value).replace(/\\s/g,'').replace(/\\.$/,'');var m=/^(\\d{1,12})(?:\\.(\\d{1,2}))?$/.exec(v);if(!m)return;f.value=m[1].replace(/^0+(?=\\d)/,'').replace(/\\B(?=(\\d{3})+(?!\\d))/g,',')+'.'+((m[2]||'')+'00').slice(0,2)})}
if(form&&b){var label=b.textContent;form.addEventListener('submit',function(){b.disabled=true;b.textContent=${JSON.stringify(T.sending).replace('…', '\\u2026')}});window.addEventListener('pageshow',function(){b.disabled=false;b.textContent=label})}})()`

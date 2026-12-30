import { PAY_PAGE_WORDS as W } from '@vento/shared'
import { html, raw } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import type { SheetPalette } from '@/documents/price-sheet-view'
import { brandRow, type PageLogo, rootVars } from './page-frame'

// The card payment link's pages (Finance slice 12 plan §7 "Pay page"; decision 0090): the pay
// page, and the result after Paystack. Server-drawn with the price sheet's frame (no board, no
// web bundle): the company's colours and logo, system fonts, 44 px targets, readable at 375 px and
// in dark mode (prefers-color-scheme). Every value goes through Hono's escaping `html`; the only
// raw inserts are fixed CSS, the palette (checked as #RRGGBB) and the nonce'd script that keeps the
// button's amount in step with the field. The buyer's name and email are never drawn (the done
// page masks the email).

type Html = HtmlEscapedString | Promise<HtmlEscapedString>

export type PayFrame = {
  nonce: string
  palette: SheetPalette
  company: string
  tagline: string | null
  logo: PageLogo | null
}

export type BankLine = { bankName: string; accountName: string; accountNumber: string }

export type PayPageView = PayFrame & {
  /** "SUB-0142 · Unit C-09 · Victoria Gardens". */
  saleLine: string
  /** "Due now ₦2,479,167.00" or "Next due 5 Jan 2027 · ₦2,479,167.00". */
  lead: string
  /** What the field holds (the prefill, or what was typed back with an error). */
  value: string
  /** The amount on the button (the prefill, or the typed amount when it reads). */
  buttonAmount: string
  max: string
  error: string | null
  action: string
  banks: BankLine[]
  narration: string
}

const CSS = `*{box-sizing:border-box}html{color-scheme:light dark}
body{margin:0;background:var(--t1);color:var(--ink);font:16px/1.5 var(--font)}
header{background:var(--band);color:var(--bt);padding:20px 16px}
.brand{display:flex;gap:12px;align-items:center;max-width:32rem;margin:0 auto}
.plate{background:#fff;border-radius:8px;padding:6px;display:flex}
.wordmark,.org{margin:0;font-weight:600;font-size:18px}.tag{margin:2px 0 0;font-size:14px;opacity:.85}
main{max-width:32rem;margin:0 auto;padding:20px 16px 40px}
.card{background:#fff;border:1px solid var(--rule);border-radius:12px;padding:20px}
h1{font-size:22px;line-height:1.3;margin:0 0 4px}.sub{margin:0 0 16px;color:var(--mu)}
.lead{font-size:18px;font-weight:600;margin:0 0 16px}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;min-height:44px;font:inherit;font-size:18px;padding:8px 12px;border:1px solid var(--t3);border-radius:8px;background:#fff;color:var(--ink)}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.hint{margin:6px 0 0;font-size:14px;color:var(--mu)}.error{margin:6px 0 0;color:#B42318;font-weight:600}
button,.button{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:16px;border:0;border-radius:8px;background:var(--band);color:var(--bt);font:inherit;font-weight:600;font-size:17px;cursor:pointer;text-decoration:none}
.note{margin:12px 0 0;font-size:14px;color:var(--mu)}
h2{font-size:16px;margin:24px 0 8px}.bank{margin:0 0 8px}.bank strong{display:block}
.mu{color:var(--mu)}
@media (prefers-color-scheme:dark){body{background:#111322;color:#ECEDF3}.card{background:#1A1D2E;border-color:#2C3048}
input{background:#111322;color:#ECEDF3;border-color:#3A3F5C}.sub,.hint,.note,.mu{color:#B4B8CC}.error{color:#FDA29B}}`

function frame(view: PayFrame, title: string, body: Html): string {
  return String(html`<!doctype html>
<html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="robots" content="noindex,nofollow">
<style nonce="${view.nonce}">${raw(rootVars(view.palette))}${raw(CSS)}</style></head>
<body><header>${brandRow({ name: view.company, tagline: view.tagline }, view.logo, { width: 120, height: 48 })}</header>
<main>${body}</main></body></html>`)
}

/** The button's amount follows the field: digits and commas only, read without a float. */
const SCRIPT = `(function(){var f=document.getElementById('amount'),b=document.getElementById('pay');if(!f||!b)return;function t(){var v=f.value.replace(/[^0-9.]/g,'');var m=/^(\\d{1,12})(?:\\.(\\d{1,2}))?$/.exec(v);if(!m){b.textContent='Pay';return}var w=m[1].replace(/^0+(?=\\d)/,'').replace(/\\B(?=(\\d{3})+(?!\\d))/g,',');var k=((m[2]||'')+'00').slice(0,2);b.textContent='Pay \\u20a6'+w+'.'+k}f.addEventListener('input',t)})()`

export function renderPayPage(v: PayPageView): string {
  const error = v.error ? html`<p class="error" id="amount-error" role="alert">${v.error}</p>` : ''
  const banks = v.banks.length
    ? html`<h2>${W.orTransfer}</h2>${v.banks.map(
        (b) =>
          html`<p class="bank"><strong>${b.bankName} ${b.accountNumber}</strong><span class="mu">${b.accountName}</span></p>`,
      )}<p class="note">${v.narration}</p>`
    : ''
  const described = v.error ? 'amount-hint amount-error' : 'amount-hint'
  const body = html`<div class="card"><h1>${W.title(v.company)}</h1><p class="sub">${v.saleLine}</p>
<p class="lead">${v.lead}</p>
<form method="post" action="${v.action}" novalidate>
<label for="amount">${W.amountLabel}</label>
<input id="amount" name="amount" inputmode="decimal" autocomplete="off" value="${v.value}" aria-describedby="${described}"${v.error ? raw(' aria-invalid="true"') : ''}>
<p class="hint" id="amount-hint">${W.amountHint(v.max)}</p>${error}
<button type="submit" id="pay">${W.pay(v.buttonAmount)}</button>
</form><p class="note">${W.processor}</p>${banks}</div>
<script nonce="${v.nonce}">${raw(SCRIPT)}</script>`
  return frame(v, W.title(v.company), body)
}

export type ResultView = PayFrame & {
  title: string
  message: string
  saleLine: string
  /** "Try again" back to the pay page, when there's something to try again. */
  retry: string | null
}

export function renderResultPage(v: ResultView): string {
  const retry = v.retry ? html`<a class="button" href="${v.retry}">${W.tryAgain}</a>` : ''
  const body = html`<div class="card" role="status"><h1>${v.title}</h1><p class="sub">${v.saleLine}</p><p>${v.message}</p>${retry}</div>`
  return frame(v, v.title, body)
}

import { PAY_PAGE_WORDS as W } from '@vento/shared'
import { html, raw } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import { type SheetContactItem, type SheetPalette, safeHref } from '@/documents/price-sheet-view'
import { brandRow, type PageLogo, rootVars } from './page-frame'

// The card payment link's pages (Finance slice 12 plan §7 "Pay page"; decision 0090): the pay
// page, and the result after Paystack. Server-drawn with the price sheet's frame (no board, no
// web bundle): the company's colours, logo (its own cacheable route), contact bar and legal
// footer, system fonts, 44 px targets, readable at 375 px and in dark mode. Every value goes
// through Hono's escaping `html`; the only raw inserts are fixed CSS, the palette (checked as
// #RRGGBB) and the nonce'd script. The buyer's name and email are never drawn (the done page
// masks the email). Three ways to get paid B2's bank-first page is pay-bank-html.ts, with its own
// style and script, so these stay exactly as slice 12 drew them for `finance.payment_page` off.

type Html = HtmlEscapedString | Promise<HtmlEscapedString>

export type PayFrame = {
  nonce: string
  palette: SheetPalette
  company: string
  tagline: string | null
  logo: PageLogo | null
  /** The price sheet's contact bar items (WhatsApp or phone, socials, website). */
  contact: SheetContactItem[]
  /** "Victoria Gardens Dev. Ltd · RC 1234567". */
  footer: string
}

export type BankLine = { bankName: string; accountName: string; accountNumber: string }

export type PayForm = {
  /** What the field holds: the prefill grouped ("2,479,167.00"), or what was typed back. */
  value: string
  /** The amount on the button, or null for plain "Pay" (what was typed doesn't read). */
  buttonAmount: string | null
  min: string
  max: string
  error: string | null
  action: string
}

export type PayPageView = PayFrame & {
  /** "SUB-0142 · Unit C-09 · Victoria Gardens". */
  saleLine: string
  /** "Due now" or "Next due 5 Jan 2027". */
  leadLabel: string
  /** The amount due now or next, large. */
  leadAmount: string
  /** The card form, or null when only a transfer can pay what's left (`cardNote` says why). */
  form: PayForm | null
  cardNote?: string
  banks: BankLine[]
  /** "SUB-0142": what the transfer's narration says. */
  narration: string
}

const CSS = `*{box-sizing:border-box}html{color-scheme:light dark}
body{margin:0;background:var(--t1);color:var(--ink);font:16px/1.5 var(--font)}
header{background:var(--band);color:var(--bt);padding:20px 16px}header.edge{box-shadow:inset 0 -1px 0 var(--rule)}
.brand{display:flex;gap:12px;align-items:center;max-width:32rem;margin:0 auto}
.plate{background:#fff;border-radius:8px;padding:6px;display:flex}.plate img{display:block}
.wordmark,.org{margin:0;font-weight:600;font-size:18px;overflow-wrap:anywhere}.tag{margin:2px 0 0;font-size:14px;opacity:.85}
main{max-width:32rem;margin:0 auto;padding:20px 16px 24px}
.card{background:#fff;border:1px solid var(--rule);border-radius:12px;padding:20px}
h1{font-size:22px;line-height:1.3;margin:0 0 4px;overflow-wrap:anywhere}.sub{margin:0 0 16px;color:var(--mu)}
.due{margin:0;color:var(--mu)}.big{margin:0 0 16px;font-size:28px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;min-height:44px;font:inherit;font-size:18px;font-variant-numeric:tabular-nums;padding:8px 12px;border:1px solid #8A8FA8;border-radius:8px;background:#fff;color:var(--ink)}
input[aria-invalid=true]{border:2px solid #B42318}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.hint{margin:6px 0 0;font-size:14px;color:var(--mu)}.error{margin:6px 0 0;color:#B42318;font-weight:600}
button.pay,.button{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:16px;border:0;border-radius:8px;background:var(--band);color:var(--bt);font:inherit;font-weight:600;font-size:17px;cursor:pointer;text-decoration:none}
button.pay[disabled]{opacity:.7;cursor:progress}
.edge button.pay,.edge .button{background:var(--ink);color:#fff}
.note{margin:12px 0 0;font-size:14px;color:var(--mu)}
h2{font-size:16px;margin:24px 0 8px}
dl{margin:0 0 12px;border:1px solid var(--rule);border-radius:8px}
.row{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 12px;border-top:1px solid var(--rule)}.row:first-child{border-top:0}
dt{flex:0 0 7.5rem;font-size:14px;color:var(--mu)}dd{flex:1;margin:0;min-width:0;display:flex;align-items:center;justify-content:space-between;gap:8px}
.v{overflow-wrap:anywhere}
.v{user-select:all;-webkit-user-select:all;font-weight:600}
.copy{min-height:44px;min-width:64px;padding:0 12px;border:1px solid #8A8FA8;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:14px;cursor:pointer}
.amount{display:flex;align-items:center;gap:10px;margin:8px 0 12px;font-size:28px;font-weight:600;font-variant-numeric:tabular-nums}
.links{display:grid;gap:0}
.cf{max-width:32rem;margin:0 auto;padding:0 16px;display:flex;flex-wrap:wrap;column-gap:20px;font-size:15px}.cf p{margin:0;display:flex;gap:6px;min-height:44px;align-items:center;overflow-wrap:anywhere}.cf a{color:inherit;text-decoration:underline;text-underline-offset:3px;display:inline-flex;align-items:center;min-height:44px}
.ft{max-width:32rem;margin:0 auto;padding:4px 16px 32px;font-size:13px;color:var(--mu)}
@media (prefers-color-scheme:dark){body{background:#111322;color:#ECEDF3}.card{background:#1A1D2E;border-color:#2C3048}
input{background:#111322;color:#ECEDF3;border-color:#6B7194}input[aria-invalid=true]{border-color:#FDA29B}
.sub,.hint,.note,.mu,.due,dt,.ft{color:#B4B8CC}.error{color:#FDA29B}dl,.row{border-color:#2C3048}.copy{border-color:#6B7194}
button.pay,.button,.edge button.pay,.edge .button{background:#ECEDF3;color:#15172B}}`

const TICK = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#15803D" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>`

function contactBar(items: SheetContactItem[]) {
  if (items.length === 0) return ''
  return html`<footer class="cf" aria-label="Contact">${items.map((i) => {
    const href = safeHref(i.href)
    const value = href
      ? html`<a href="${href}"${href.startsWith('https://') ? raw(' rel="noopener noreferrer"') : ''}>${i.value}</a>`
      : html`${i.value}`
    return html`<p>${i.label ? html`<b>${i.label}</b> ` : ''}${value}</p>`
  })}</footer>`
}

/** The page around `body`; the bank-first page passes its own `css` (B2), slice 12's pages theirs. */
export function frame(
  view: PayFrame,
  title: string,
  body: Html,
  script: string | null = null,
  css: string = CSS,
): string {
  const edge = view.palette.bandNeedsEdge
  return String(html`<!doctype html>
<html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="robots" content="noindex,nofollow">
<style nonce="${view.nonce}">${raw(rootVars(view.palette))}${raw(css)}</style></head>
<body${edge ? raw(' class="edge"') : ''}><header${edge ? raw(' class="edge"') : ''}>${brandRow({ name: view.company, tagline: view.tagline }, view.logo, { width: 120, height: 48 })}</header>
<main>${body}</main>${contactBar(view.contact)}<p class="ft">${view.footer}</p>${script ? html`<script nonce="${view.nonce}">${raw(script)}</script>` : ''}</body></html>`)
}

/**
 * The page's script, in plain ES5: the button follows the field (`readPayAmount`'s rule exactly:
 * spaces and commas go, then a leading ₦, N or NGN and a trailing dot; digits with up to two
 * decimals, else plain "Pay"), the field regroups on blur, the button says "Opening Paystack…"
 * once tapped and comes back on pageshow (the Back button), and the transfer rows get Copy.
 */
export const PAY_SCRIPT = `(function(){var f=document.getElementById('amount'),b=document.getElementById('pay'),form=document.getElementById('payform');
function read(v){v=String(v).replace(/[\\s,]/g,'').replace(/^(\\u20a6|NGN|N)/i,'').replace(/\\.$/,'');var m=/^(\\d{1,12})(?:\\.(\\d{1,2}))?$/.exec(v);if(!m)return null;return {w:m[1].replace(/^0+(?=\\d)/,''),k:((m[2]||'')+'00').slice(0,2)}}
function grouped(a){return a.w.replace(/\\B(?=(\\d{3})+(?!\\d))/g,',')+'.'+a.k}
function t(){if(!f||!b)return;var a=read(f.value);b.textContent=a?'Pay \\u20a6'+grouped(a):'Pay'}
if(f&&b){f.addEventListener('input',t);f.addEventListener('blur',function(){var a=read(f.value);if(a)f.value=grouped(a)});t()}
if(form&&b){form.addEventListener('submit',function(){b.disabled=true;b.textContent=${JSON.stringify(W.opening).replace('…', '\\u2026')}});window.addEventListener('pageshow',function(){b.disabled=false;t()})}
var cs=document.querySelectorAll('[data-copy]');for(var i=0;i<cs.length;i++){(function(c){c.hidden=false;c.addEventListener('click',function(){var el=document.getElementById(c.getAttribute('data-copy'));if(!el||!navigator.clipboard)return;navigator.clipboard.writeText(el.textContent).then(function(){c.textContent=${JSON.stringify(W.copied)};setTimeout(function(){c.textContent=${JSON.stringify(W.copy)}},2000)},function(){})})})(cs[i])}})()`

function copyRow(id: string, label: string, value: string) {
  return html`<div class="row"><dt>${label}</dt><dd><span class="v" id="${id}">${value}</span><button type="button" class="copy" data-copy="${id}" aria-label="${W.copy} ${label.toLowerCase()}" hidden>${W.copy}</button></dd></div>`
}

function transfer(v: PayPageView) {
  if (v.banks.length === 0) return ''
  return html`<h2>${W.orTransfer}</h2>${v.banks.map(
    (b, i) =>
      html`<dl>${copyRow(`b${i}-bank`, W.bank, b.bankName)}${copyRow(`b${i}-number`, W.accountNumber, b.accountNumber)}${copyRow(`b${i}-name`, W.accountName, b.accountName)}${copyRow(`b${i}-narration`, W.narration, v.narration)}</dl>`,
  )}`
}

export function payForm(f: PayForm) {
  const error = f.error ? html`<p class="error" id="amount-error" role="alert">${f.error}</p>` : ''
  const described = f.error ? 'amount-error amount-hint' : 'amount-hint'
  const invalid = f.error ? raw(' aria-invalid="true" autofocus') : ''
  const button = f.buttonAmount ? W.pay(f.buttonAmount) : W.payPlain
  return html`<form method="post" action="${f.action}" id="payform" novalidate>
<label for="amount">${W.amountLabel}</label>
<input id="amount" name="amount" inputmode="decimal" autocomplete="off" value="${f.value}" aria-describedby="${described}"${invalid}>
${error}<p class="hint" id="amount-hint">${W.amountHint(f.min, f.max)}</p>
<button type="submit" class="pay" id="pay">${button}</button>
</form><p class="note">${W.processor}</p>`
}

export function renderPayPage(v: PayPageView): string {
  const card = v.form ? payForm(v.form) : html`<p>${v.cardNote ?? ''}</p>`
  const body = html`<div class="card"><h1>${W.title(v.company)}</h1><p class="sub">${v.saleLine}</p>
<p class="due">${v.leadLabel}</p><p class="big">${v.leadAmount}</p>${card}${transfer(v)}</div>`
  const title = W.title(v.company)
  return frame(v, v.form?.error ? W.errorTitle(title) : title, body, PAY_SCRIPT)
}

export type ResultLink = { href: string; label: string }

export type ResultView = PayFrame & {
  title: string
  message: string
  saleLine: string
  /** Payment received: the amount, large, with a tick. */
  amount: string | null
  /** Try again, Check again: each a link, when there's something to do. */
  links: ResultLink[]
}

export function renderResultPage(v: ResultView): string {
  const amount = v.amount ? html`<p class="amount">${raw(TICK)}<span>${v.amount}</span></p>` : ''
  const links = v.links.length
    ? html`<div class="links">${v.links.map((l) => html`<a class="button" href="${l.href}">${l.label}</a>`)}</div>`
    : ''
  const body = html`<div class="card"><h1>${v.title}</h1><p class="sub">${v.saleLine}</p>${amount}<p>${v.message}</p>${links}</div>`
  return frame(v, v.title, body)
}

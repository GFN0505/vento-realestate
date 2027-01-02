import { PAY_PAGE_WORDS as W } from '@vento/shared'
import { html, raw } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import { safeHref } from '@/documents/price-sheet-view'
import { type BankLine, frame, type PayForm, type PayFrame, payForm } from './pay-html'
import { SENT_CSS, SENT_SCRIPT, type SentView, sentSection } from './pay-sent-html'

// The payment page, bank first (three ways to get paid B2, plan §10; decision 0091): the
// company's bank account in the sale's currency, the payment reference and the one amount to
// send, each with Copy; the card, when it can be taken, folded under *Other ways to pay*. Its own
// style and script, so slice 12's card page (the flag off) is drawn exactly as before. The page
// works with no script at all: the values are plain text, Copy buttons appear only with script,
// and <details> opens without it. The buyer's own virtual account is never drawn (slice 12's
// rule: it's named after them); a line says they can use it when they have one.

type Html = HtmlEscapedString | Promise<HtmlEscapedString>

export type BankDetails = {
  accounts: BankLine[]
  /** "SUB0142G": what the transfer's narration says. */
  reference: string
  /** The amount to send: drawn (`text`) and copied (`exact`, digits only). */
  amount: { text: string; exact: string }
}

export type BankFirstView = PayFrame & {
  saleLine: string
  /** "Due now" or "Next due 5 Jan 2027", from the amount to send. */
  leadLabel: string
  leadAmount: string
  /** The sale's currency: the bank heading names it when it isn't naira. */
  currency: string
  /**
   * Paystack didn't answer: the warning, and where Try card again goes. Or Pay was refused
   * because Paystack is paused (B6): the same notice with no Try card again (`retry` null).
   */
  down: { title: string; message: string; retry: string | null } | null
  /** Null when no account is shown in the sale's currency. */
  bank: BankDetails | null
  /** "These bank details changed on …", when they differ from the first set this link showed. */
  changed: string | null
  /** The buyer has their own virtual account in this currency (its number is never drawn). */
  ownToo: boolean
  /** The card form, or null when a card can't be taken now. */
  card: PayForm | null
  /** Other ways to pay starts open (a refused amount, Try again from Paystack). */
  openOther: boolean
  /** B3's "I've sent it" under the bank details; null without them. */
  sent: SentView | null
}

// Colours come from page-frame's variables; dark mode swaps the same variables, so each rule is
// written once. Values are stacked under their labels (U1): at 320 px a label beside a 10-digit
// number and a Copy button doesn't fit.
const CSS = `*{box-sizing:border-box}html{color-scheme:light dark}
:root{--bg:var(--t1);--card:#fff;--ref:var(--t2);--edge:#8A8FA8;--bad:#B42318;--warn-bg:#FEF3F2;--focus:var(--accent)}
@media (prefers-color-scheme:dark){:root{--bg:#111322;--card:#1A1D2E;--ref:#242840;--ink:#ECEDF3;--mu:#B4B8CC;--rule:#2C3048;--edge:#6B7194;--bad:#FDA29B;--warn-bg:#2A1B1E;--focus:#ECEDF3}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 var(--font)}
header{background:var(--band);color:var(--bt);padding:20px 16px}header.edge{box-shadow:inset 0 -1px 0 var(--rule)}
.brand{display:flex;gap:12px;align-items:center;max-width:32rem;margin:0 auto}
.plate{background:#fff;border-radius:8px;padding:6px;display:flex}.plate img{display:block}
.wordmark,.org{margin:0;font-weight:600;font-size:18px;overflow-wrap:anywhere}.tag{margin:2px 0 0;font-size:14px;opacity:.85}
main{max-width:32rem;margin:0 auto;padding:20px 16px 24px}
.card{background:var(--card);border:1px solid var(--rule);border-radius:12px;padding:20px}
h1{font-size:22px;line-height:1.3;margin:0 0 4px;overflow-wrap:anywhere}.sub{margin:0 0 16px;color:var(--mu)}
.due{margin:0;color:var(--mu)}.big{margin:0 0 16px;font-size:28px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}
h2{font-size:17px;margin:20px 0 8px}h3{font-size:15px;margin:16px 0 6px}
dl{margin:0 0 12px;border:1px solid var(--rule);border-radius:8px;overflow:hidden}
.row{display:block;padding:8px 6px 8px 12px;border-top:1px solid var(--rule)}.row:first-child{border-top:0}
dt{font-size:13px;color:var(--mu)}
dd{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0}
.v{flex:1;min-width:0;overflow-wrap:anywhere;font-weight:600;user-select:all;-webkit-user-select:all}
.nw{white-space:nowrap;font-variant-numeric:tabular-nums}
.copy{flex:none;min-width:5.5rem;min-height:44px;padding:0 12px;border:1px solid var(--edge);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:14px;cursor:pointer}
dl.ref{margin-bottom:6px;background:var(--ref);border-color:var(--ref)}
.ref .v{font-size:20px;letter-spacing:.02em}
.put{margin:0 0 12px;font-size:14px;color:var(--mu)}
.note{margin:12px 0 0;font-size:14px;color:var(--mu)}
.notice{margin:0 0 16px;padding:12px;border:1px solid var(--bad);border-radius:8px;background:var(--warn-bg)}
.notice p{margin:0}.notice p+p{margin-top:4px}
.again{display:inline-flex;align-items:center;min-height:44px;margin-top:4px;color:inherit;font-weight:600;text-decoration:underline;text-underline-offset:3px}
.reach{display:flex;align-items:center;justify-content:center;min-height:44px;margin-top:12px;border:1px solid var(--edge);border-radius:8px;color:inherit;font-weight:600;text-decoration:none}
details{margin-top:20px;border-top:1px solid var(--rule)}
summary{display:flex;align-items:center;justify-content:space-between;min-height:44px;font-weight:600;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:"";width:8px;height:8px;margin-right:6px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);transition:transform .15s}
details[open]>summary::after{transform:rotate(-135deg)}
@media (prefers-reduced-motion:reduce){summary::after{transition:none}}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;min-height:44px;font:inherit;font-size:18px;font-variant-numeric:tabular-nums;padding:8px 12px;border:1px solid var(--edge);border-radius:8px;background:var(--card);color:var(--ink)}
input[aria-invalid=true]{border:2px solid var(--bad)}
input:focus-visible,button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.hint{margin:6px 0 0;font-size:14px;color:var(--mu)}.error{margin:6px 0 0;color:var(--bad);font-weight:600}
button.pay{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:16px;border:0;border-radius:8px;background:var(--band);color:var(--bt);font:inherit;font-weight:600;font-size:17px;cursor:pointer}
button.pay[disabled]{opacity:.7;cursor:progress}
.edge button.pay{background:var(--ink);color:var(--card)}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.hand{margin:0 0 12px;font-size:14px;font-weight:600}
.cf{max-width:32rem;margin:0 auto;padding:0 16px;display:flex;flex-wrap:wrap;column-gap:20px;font-size:15px}.cf p{margin:0;display:flex;gap:6px;min-height:44px;align-items:center;overflow-wrap:anywhere}.cf a{color:inherit;text-decoration:underline;text-underline-offset:3px;display:inline-flex;align-items:center;min-height:44px}
.ft{max-width:32rem;margin:0 auto;padding:4px 16px 32px;font-size:13px;color:var(--mu)}
@media (prefers-color-scheme:dark){.edge button.pay,button.pay{background:var(--ink);color:#15172B}}
@media (max-width:360px){.card{padding:16px}}`

const w = (s: string) => JSON.stringify(s)

/**
 * The page's script, in plain ES5: the card form's button follows the field (slice 12's rule,
 * `readPayAmount`), and each Copy button appears, copies its value (`data-value` when the drawn
 * text isn't what to paste, as the amount), says so in one status line for screen readers, and
 * when the browser refuses, selects the value and says how to copy it by hand.
 */
export const BANK_SCRIPT = `(function(){var f=document.getElementById('amount'),b=document.getElementById('pay'),form=document.getElementById('payform'),st=document.getElementById('copy-status');
function read(v){v=String(v).replace(/[\\s,]/g,'').replace(/^(\\u20a6|NGN|N)/i,'').replace(/\\.$/,'');var m=/^(\\d{1,12})(?:\\.(\\d{1,2}))?$/.exec(v);if(!m)return null;return {w:m[1].replace(/^0+(?=\\d)/,''),k:((m[2]||'')+'00').slice(0,2)}}
function grouped(a){return a.w.replace(/\\B(?=(\\d{3})+(?!\\d))/g,',')+'.'+a.k}
function t(){if(!f||!b)return;var a=read(f.value);b.textContent=a?'Pay \\u20a6'+grouped(a):'Pay'}
if(f&&b){f.addEventListener('input',t);f.addEventListener('blur',function(){var a=read(f.value);if(a)f.value=grouped(a)});t()}
if(form&&b){form.addEventListener('submit',function(){b.disabled=true;b.textContent=${w(W.opening).replace('…', '\\u2026')}});window.addEventListener('pageshow',function(){b.disabled=false;t()})}
function say(m,seen){if(!st)return;st.textContent='';st.className=seen?'hand':'sr';setTimeout(function(){st.textContent=m},50)}
function pick(el){var r=document.createRange();r.selectNodeContents(el);var s=window.getSelection();if(s){s.removeAllRanges();s.addRange(r)}}
function byHand(el){pick(el);say(${w(W.copyByHand)},true)}
var cs=document.querySelectorAll('[data-copy]');for(var i=0;i<cs.length;i++){(function(c){c.hidden=false;c.addEventListener('click',function(){var el=document.getElementById(c.getAttribute('data-copy'));if(!el)return;var v=el.getAttribute('data-value')||el.textContent;if(!navigator.clipboard){byHand(el);return}
navigator.clipboard.writeText(v).then(function(){var n=c.getAttribute('data-name');clearTimeout(c._t);c.textContent=${w(W.copied)};c.setAttribute('aria-label',${w(W.copied)}+' '+n);say(${w(W.copiedWhat('%'))}.replace('%',c.getAttribute('data-what')),false);c._t=setTimeout(function(){c.textContent=${w(W.copy)};c.setAttribute('aria-label',${w(W.copy)}+' '+n)},2000)},function(){byHand(el)})})})(cs[i])}})()`

type Row = {
  id: string
  label: string
  value: string
  /** What Copy pastes when it isn't the drawn text (the amount's plain digits). */
  exact?: string
  /** Don't wrap: numbers, the reference and the amount read as one piece. */
  nowrap?: boolean
  /** Which account, in Copy's label, when there are several. */
  of?: string
}

function copyRow(r: Row) {
  const exact = r.exact ? html` data-value="${r.exact}"` : ''
  const what = r.of ? `${r.label}, ${r.of}` : r.label
  return html`<div class="row"><dt>${r.label}</dt><dd><span class="v${r.nowrap ? ' nw' : ''}"${exact} id="${r.id}">${r.value}</span><button type="button" class="copy" data-copy="${r.id}" data-what="${r.label}" data-name="${what.toLowerCase()}" aria-label="${W.copy} ${what.toLowerCase()}" hidden>${W.copy}</button></dd></div>`
}

/** A 10-digit NUBAN stays whole; a 22-character IBAN may wrap, or it pushes Copy off at 320 px. */
const WHOLE = 14

function account(a: BankLine, i: number, many: boolean) {
  const of = many ? a.bankName : undefined
  return html`${many ? html`<h3>${a.bankName}</h3>` : ''}<dl>${copyRow({ id: `b${i}-bank`, label: W.bank, value: a.bankName, of })}${copyRow({ id: `b${i}-number`, label: W.accountNumber, value: a.accountNumber, nowrap: a.accountNumber.length <= WHOLE, of })}${copyRow({ id: `b${i}-name`, label: W.accountName, value: a.accountName, of })}</dl>`
}

function bankSection(v: BankFirstView, b: BankDetails) {
  const many = b.accounts.length > 1
  const changed = v.changed ? html`<p class="notice" role="note">${v.changed}</p>` : ''
  const own = v.ownToo ? html`<p class="note">${W.ownAccountToo}</p>` : ''
  return html`<h2>${W.bankHeading(v.currency, many)}</h2>${changed}${b.accounts.map((a, i) => account(a, i, many))}
<dl class="ref">${copyRow({ id: 'reference', label: W.paymentReference, value: b.reference, nowrap: true })}</dl>
<p class="put">${W.putReference}</p>
<dl>${copyRow({ id: 'amount-due', label: W.amount, value: b.amount.text, exact: b.amount.exact, nowrap: true })}</dl>
<p id="copy-status" class="sr" role="status"></p>${own}${v.sent ? sentSection(v.sent) : ''}`
}

/** No account in the sale's currency: who sends the details, and a way to reach them. */
function noBank(v: BankFirstView) {
  const reach = v.contact.find((c) => c.label === 'WhatsApp' || c.label === 'Call')
  const href = reach ? safeHref(reach.href) : null
  const button =
    reach && href
      ? html`<a class="reach" href="${href}"${href.startsWith('https://') ? raw(' rel="noopener noreferrer"') : ''}>${W.contactBy(reach.label ?? '')}</a>`
      : ''
  return html`<p>${v.company} ${W.detailsFollow} ${W.dontPayYet}</p>${button}`
}

function otherWays(v: BankFirstView, card: PayForm) {
  // With no account to show, the card is the only way now, so it starts open.
  const open = v.openOther || !v.bank ? raw(' open') : ''
  return html`<details${open}><summary>${W.otherWays}</summary><h3>${W.byCard}</h3>${payForm(card)}</details>`
}

function downNotice(d: NonNullable<BankFirstView['down']>) {
  const again = d.retry ? html`<a class="again" href="${d.retry}">${W.tryCardAgain}</a>` : ''
  return html`<div class="notice" role="alert"><p><b>${d.title}</b></p><p>${d.message}</p>${again}</div>`
}

export function renderBankFirstPage(v: BankFirstView): string {
  const body: Html = html`<div class="card"><h1>${W.title(v.company)}</h1><p class="sub">${v.saleLine}</p>
${v.down ? downNotice(v.down) : ''}<p class="due">${v.leadLabel}</p><p class="big">${v.leadAmount}</p>
${v.bank ? bankSection(v, v.bank) : noBank(v)}${v.card ? otherWays(v, v.card) : ''}</div>`
  const title = W.title(v.company)
  const refused = v.card?.error || v.sent?.error || v.sent?.full
  const script = v.sent ? `${BANK_SCRIPT};${SENT_SCRIPT}` : BANK_SCRIPT
  return frame(v, refused ? W.errorTitle(title) : title, body, script, `${CSS}\n${SENT_CSS}`)
}

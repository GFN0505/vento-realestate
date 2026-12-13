import { PRICE_SHEET_WORDS } from '@vento/shared'
import { html, raw } from 'hono/html'
import {
  type SheetContactItem,
  type SheetPalette,
  type SheetRowView,
  type SheetView,
  safeHref,
} from '@/documents/price-sheet-view'

// The public price sheet page and the staff preview (design price-sheet.md §8; the mock
// docs/design/claude-design/price-sheet-mock.html is the reference, its markup and CSS lifted
// here). Plain HTML with inline CSS under a nonce: no JavaScript, no web fonts, no outside
// requests but the logo. One calm document: band, one table, Download PDF, the validity note,
// the contact bar. Every value goes through Hono's escaping `html`; the only raw inserts are the
// CSS below and colours that contrast.ts produced (checked again as #RRGGBB).

export type SheetLogo = { src: string; width: number; height: number }

export type SheetPageOptions = {
  nonce: string
  logo: SheetLogo | null
  /** The Download PDF link; null in the staff preview. */
  pdfHref: string | null
}

const HEX = /^#[0-9A-F]{6}$/

/** A colour for a CSS custom property; anything that isn't #RRGGBB never reaches the page. */
function colour(value: string, fallback: string): string {
  return HEX.test(value) ? value : fallback
}

function rootVars(p: SheetPalette): string {
  return `:root{--band:${colour(p.band, '#1E2235')};--bt:${colour(p.bandText, '#FFFFFF')};--accent:${colour(p.accent, '#7B84A8')};--t1:${colour(p.tint1, '#F5F5F6')};--t2:${colour(p.tint2, '#EBEBED')};--t3:${colour(p.tint3, '#D8D8DC')};--ink:#15172B;--mu:#4A4F6E;--rule:#E3E5F3;--font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}`
}

// The band's text lines up with the table below: .in is main's width less its side padding.
// A brand too close to white (bandNeedsEdge, under 1.3:1) can't carry the button or outline the
// cards: the button is filled with ink and the card and its rows take the rule colour.
// From the mock's public page, without its captions and A4 papers. The body is white (the mock's
// grey only framed the page). One change the coordinator asked for: from 640 px a price range
// stays on one line (nowrap, a wider price column); on a phone it may wrap.
const CSS = `*{box-sizing:border-box}html{color-scheme:light}body{margin:0;background:#fff;font:16px/1.5 var(--font);color:var(--ink)}h1,h2,p{margin:0}
a{color:inherit}a:focus-visible{outline:3px solid var(--ink);outline-offset:2px}.cf a:focus-visible{outline-color:var(--bt)}
.page{background:#fff;max-width:1280px;margin:0 auto}
.band{background:var(--band);color:var(--bt);border-bottom:4px solid var(--accent);padding:24px 20px 32px}.band.edge{box-shadow:inset 0 -1px 0 var(--rule)}.in{max-width:720px;margin:0 auto}
.brand{display:flex;align-items:center;gap:12px}.plate{background:#fff;border-radius:10px;padding:8px 12px;min-height:48px;display:flex;align-items:center}.plate img{display:block}
.org{font-weight:600;overflow-wrap:anywhere}.tag{font-size:14px}.wordmark{font-weight:600;font-size:22px;line-height:1.2;overflow-wrap:anywhere}
.band h1{font-size:30px;line-height:1.15;font-weight:600;letter-spacing:-.01em;margin-top:32px;overflow-wrap:anywhere}.band .sub{margin-top:6px;font-size:16px}.band .asat{margin-top:2px;font-size:14px}
main{max-width:760px;margin:0 auto;padding:32px 20px 8px}
.proj{margin-bottom:48px}.proj h2{font-size:22px;line-height:1.25;font-weight:600;margin-bottom:16px;overflow-wrap:anywhere}
.tbl{background:var(--t1);border:1px solid var(--t3);border-radius:14px;overflow:hidden}
.hd{display:none}
.r{display:grid;grid-template-columns:1fr auto;grid-template-areas:"ty ty" "pr un" "pl pl";gap:4px 16px;padding:16px 18px;border-top:1px solid var(--t3)}.r:first-of-type{border-top:0}
.ty{grid-area:ty;font-weight:600;overflow-wrap:anywhere}.pr{grid-area:pr;text-align:left;font-variant-numeric:tabular-nums}.pr b{display:block;font-weight:600}.pr span{display:block;font-size:14px;color:var(--mu)}
.un{grid-area:un;text-align:right;align-self:start}.un b{font-weight:600}.lf{color:var(--mu);font-size:14px}.pl{grid-area:pl;color:var(--mu);font-size:14px;margin-top:4px}
.sold{color:#BE123C;font-weight:600}.so .pr b{font-weight:400;color:var(--mu)}
.empty{padding:24px 18px;text-align:center}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:10px;background:var(--band);color:var(--bt);font:600 16px var(--font);text-decoration:none;width:100%}
.valid{font-size:13px;color:var(--mu);margin:24px 0 0;max-width:62ch}
.cf{background:var(--band);color:var(--bt);border-radius:14px;padding:20px;margin:32px 20px 24px;max-width:720px;display:grid;gap:2px;font-size:15px}.cf.edge{outline:1px solid var(--rule)}.cf p{display:flex;gap:8px;min-height:44px;align-items:center;overflow-wrap:anywhere}.cf b{font-weight:600}.cf a{text-decoration:underline;text-underline-offset:3px;display:inline-flex;align-items:center;min-height:44px}
.page.edge .btn{background:var(--ink);color:#fff}.page.edge .tbl{border-color:var(--rule)}.page.edge .r{border-top-color:var(--rule)}
.ft{padding:0 20px 24px;font-size:13px;color:var(--mu);max-width:760px;margin:0 auto}
@media(min-width:640px){.band{padding:32px}.band h1{font-size:44px}main{padding:48px 32px 8px}.btn{width:auto}
.hd,.r{display:grid;grid-template-columns:1.6fr 2.2fr .9fr 2.1fr;grid-template-areas:none;gap:16px;align-items:start}.hd{padding:12px 18px;font:600 11px var(--font);letter-spacing:.08em;text-transform:uppercase;color:var(--mu);border-bottom:1px solid var(--t3)}.hd [role=columnheader]:nth-child(2){text-align:right}.pr{text-align:right}.pr b{white-space:nowrap}.hd [role=columnheader]:nth-child(3){text-align:center}
.ty,.pr,.un,.pl{grid-area:auto}.un{text-align:center}.pl{font-size:15px;margin-top:0}.lf{display:none}.in{max-width:816px}main{max-width:880px}.cf{margin:32px auto 24px;max-width:816px;display:flex;flex-wrap:wrap;column-gap:28px;row-gap:0}.cf p{min-height:36px;white-space:nowrap;overflow-wrap:normal}.ft{max-width:880px;padding:0 32px 24px}}
@media print{.btn{display:none}.band,.cf{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`

/** Fits the logo in the plate's 110 × 30 box without stretching. */
function logoBox(logo: SheetLogo): { width: number; height: number } {
  const scale = Math.min(110 / logo.width, 30 / logo.height)
  return {
    width: Math.max(1, Math.round(logo.width * scale)),
    height: Math.max(1, Math.round(logo.height * scale)),
  }
}

function brandRow(view: SheetView, logo: SheetLogo | null) {
  const tag = view.tagline ? html`<p class="tag">${view.tagline}</p>` : ''
  if (!logo) {
    return html`<div class="brand"><div><p class="wordmark">${view.organizationName}</p>${tag}</div></div>`
  }
  const box = logoBox(logo)
  return html`<div class="brand"><div class="plate"><img src="${logo.src}" alt="" width="${box.width}" height="${box.height}"></div><div><p class="org">${view.organizationName}</p>${tag}</div></div>`
}

function linkOrText(text: string, href: string | null) {
  // Checked again here: the view already dropped anything that isn't ours.
  if (href && safeHref(href)) {
    const external = href.startsWith('https://') ? raw(' rel="noopener noreferrer"') : ''
    return html`<a href="${href}"${external}>${text}</a>`
  }
  return html`${text}`
}

function row(r: SheetRowView) {
  const left = r.soldOut
    ? html`<span class="sold">${r.left}</span>`
    : html`<b>${r.left}</b> <span class="lf">${PRICE_SHEET_WORDS.left}</span>`
  return html`<div class="r${r.soldOut ? ' so' : ''}" role="row"><div class="ty" role="rowheader">${r.name}</div><div class="pr" role="cell">${r.price ? html`<b>${r.price}</b>` : ''}${r.finish ? html`<span>${r.finish}</span>` : ''}</div><div class="un" role="cell">${left}</div><div class="pl" role="cell">${r.plans}</div></div>`
}

function table(view: SheetView) {
  const t = view.table
  const head = PRICE_SHEET_WORDS.columns.map((c) => html`<div role="columnheader">${c}</div>`)
  return html`<section class="proj" aria-labelledby="s1"><h2 id="s1">${t.name}</h2><div class="tbl" role="table" aria-label="${t.name}"><div class="hd" role="row">${head}</div>${t.rows.map(row)}</div></section>`
}

function contactBar(view: SheetView) {
  if (view.contact.length === 0) return ''
  const edge = view.palette.bandNeedsEdge ? ' edge' : ''
  const items = view.contact.map(
    (i: SheetContactItem) =>
      html`<p>${i.label ? html`<b>${i.label}</b> ` : ''}${linkOrText(i.value, i.href)}</p>`,
  )
  return html`<footer class="cf${edge}" aria-label="Contact">${items}</footer>`
}

function head(view: SheetView, nonce: string) {
  return html`<!doctype html>
<html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${view.projectName} · ${view.organizationName}</title>
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="only light">
<meta name="theme-color" content="${colour(view.palette.band, '#1E2235')}">
<meta property="og:title" content="${view.projectName} · ${view.organizationName}"><meta property="og:description" content="${view.ogDescription}">
<style nonce="${nonce}">${raw(rootVars(view.palette))}
${raw(CSS)}</style></head>`
}

/** The whole page: the sheet, or the no-prices and all-taken states (both 200, no table). */
export function renderSheetPage(view: SheetView, options: SheetPageOptions): string {
  const ready = view.state === 'ready'
  const download =
    ready && options.pdfHref
      ? html`<a class="btn" href="${options.pdfHref}" download>${PRICE_SHEET_WORDS.download}</a>`
      : ''
  const body = ready
    ? html`${table(view)}${download}`
    : html`<div class="tbl"><p class="empty">${view.emptyMessage}</p></div>`
  return String(html`${head(view, options.nonce)}<body><div class="page${view.palette.bandNeedsEdge ? ' edge' : ''}"><header class="band${view.palette.bandNeedsEdge ? ' edge' : ''}"><div class="in">
${brandRow(view, options.logo)}
<h1>${view.projectName}</h1>${view.location ? html`<p class="sub">${view.location}</p>` : ''}<p class="asat">${view.asAtLine}</p></div></header>
<main>${body}<p class="valid">${view.validity}</p></main>
${contactBar(view)}<p class="ft">${view.footer}</p></div></body></html>`)
}

const NEUTRAL_CSS = `*{box-sizing:border-box}html{color-scheme:light}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#15172B;font:18px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;padding:16px}
main{max-width:30em;text-align:center}svg{display:block;margin:0 auto 12px}p{margin:0}a{color:inherit;display:inline-flex;align-items:center;min-height:44px;margin-top:8px}a:focus-visible{outline:3px solid #15172B;outline-offset:2px}`

const LINK_OFF_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#15172B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17H7A5 5 0 0 1 7 7"/><path d="M15 7h2a5 5 0 0 1 4 8"/><line x1="8" y1="12" x2="12" y2="12"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`

/**
 * The neutral page (design §3): unbranded and identical for every dead link, rate limit and PDF
 * failure, so it never says whose link it was.
 */
export function renderNeutralPage(
  nonce: string,
  message: string,
  retry?: { href: string; label: string },
): string {
  return String(html`<!doctype html>
<html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Price sheet</title><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="only light">
<style nonce="${nonce}">${raw(NEUTRAL_CSS)}</style></head>
<body><main>${raw(LINK_OFF_ICON)}<p>${message}</p>${retry ? html`<a href="${retry.href}">${retry.label}</a>` : ''}</main></body></html>`)
}

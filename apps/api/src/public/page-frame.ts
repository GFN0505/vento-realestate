import { html, raw } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import type { SheetPalette } from '@/documents/price-sheet-view'

// What every public page shares (decisions 0044, 0046): the palette as CSS variables, the band's
// brand row (logo plate or wordmark), and the neutral page for dead links, limits and faults.
// Light only (the neutral page may opt into dark), system fonts, nothing from outside but the logo route. Every value goes through
// Hono's escaping `html`; the only raw inserts are fixed CSS and colours checked as #RRGGBB.

type Html = HtmlEscapedString | Promise<HtmlEscapedString>

export type PageLogo = { src: string; width: number; height: number }

const HEX = /^#[0-9A-F]{6}$/

/** A colour for a CSS custom property; anything that isn't #RRGGBB never reaches the page. */
export function colour(value: string, fallback: string): string {
  return HEX.test(value) ? value : fallback
}

export const PAGE_FONT =
  'ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif'

/** The palette as `:root` variables (contrast.ts made it; checked again here). */
export function rootVars(p: SheetPalette): string {
  return `:root{--band:${colour(p.band, '#1E2235')};--bt:${colour(p.bandText, '#FFFFFF')};--accent:${colour(p.accent, '#7B84A8')};--t1:${colour(p.tint1, '#F5F5F6')};--t2:${colour(p.tint2, '#EBEBED')};--t3:${colour(p.tint3, '#D8D8DC')};--ink:#15172B;--mu:#4A4F6E;--rule:#E3E5F3;--font:${PAGE_FONT}}`
}

/** Fits the logo in a `maxWidth` × `maxHeight` box without stretching. */
export function logoBox(
  logo: PageLogo,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const scale = Math.min(maxWidth / logo.width, maxHeight / logo.height)
  return {
    width: Math.max(1, Math.round(logo.width * scale)),
    height: Math.max(1, Math.round(logo.height * scale)),
  }
}

/**
 * The band's brand row: the logo on its white plate with the company name and tagline beside it,
 * or the name as a wordmark over the tagline when there's no logo.
 */
export function brandRow(
  brand: { name: string; tagline: string | null },
  logo: PageLogo | null,
  box: { width: number; height: number },
): Html {
  const tag = brand.tagline ? html`<p class="tag">${brand.tagline}</p>` : ''
  if (!logo) {
    return html`<div class="brand"><div><p class="wordmark">${brand.name}</p>${tag}</div></div>`
  }
  const fit = logoBox(logo, box.width, box.height)
  return html`<div class="brand"><div class="plate"><img src="${logo.src}" alt="" width="${fit.width}" height="${fit.height}"></div><div><p class="org">${brand.name}</p>${tag}</div></div>`
}

const NEUTRAL_CSS = `*{box-sizing:border-box}html{color-scheme:light}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fff;color:#15172B;font:18px/1.5 ${PAGE_FONT};padding:16px}
main{max-width:30em;text-align:center}svg{display:block;margin:0 auto 12px}p{margin:0}a{color:inherit;display:inline-flex;align-items:center;min-height:44px;margin-top:8px;text-decoration:underline;text-underline-offset:3px}a:focus-visible{outline:3px solid #15172B;outline-offset:2px}`

/** The neutral page in dark mode too (the pay pages'); the price sheet's stays light only. */
const NEUTRAL_DARK_CSS = `html{color-scheme:light dark}@media (prefers-color-scheme:dark){body{background:#111322;color:#ECEDF3}svg path,svg line,svg circle{stroke:#ECEDF3}a:focus-visible{outline-color:#ECEDF3}}`

export const LINK_OFF_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#15172B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17H7A5 5 0 0 1 7 7"/><path d="M15 7h2a5 5 0 0 1 4 8"/><line x1="8" y1="12" x2="12" y2="12"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`

/** An "i" in a circle: for a page that isn't a dead link (a file too big, an upload too slow). */
export const INFO_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#15172B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`

export type NeutralLink = { href: string; label: string; external?: boolean }

/**
 * The neutral page: unbranded, the same for every dead link, limit and fault of a kind, so it never
 * says whose link it was. `link` is a way on (Try again, or the developer's own WhatsApp).
 */
export function renderNeutralPage(
  nonce: string,
  message: string,
  link?: NeutralLink,
  title = 'Price sheet',
  options: { dark?: boolean; icon?: 'link_off' | 'info' } = {},
): string {
  const icon = options.icon === 'info' ? INFO_ICON : LINK_OFF_ICON
  const rel = link?.external ? raw(' rel="noopener noreferrer"') : ''
  const scheme = options.dark ? 'light dark' : 'only light'
  const css = options.dark ? NEUTRAL_CSS + NEUTRAL_DARK_CSS : NEUTRAL_CSS
  return String(html`<!doctype html>
<html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="${scheme}">
<style nonce="${nonce}">${raw(css)}</style></head>
<body><main>${raw(icon)}<p>${message}</p>${link ? html`<a href="${link.href}"${rel}>${link.label}</a>` : ''}</main></body></html>`)
}

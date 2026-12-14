import {
  APPLICATION_FIELD_ORDER,
  APPLICATION_HONEYPOT,
  APPLICATION_WORDS,
  type ApplicationValues,
  applicationPrivacyNotice,
  type FormSnapshot,
  HEARD_FROM_LABELS,
  HEARD_FROM_SOURCES,
  KYC_SOURCE_OF_FUNDS_LABELS,
  KYC_SOURCES_OF_FUNDS,
  APPLICATION_PAGE_WORDS as P,
  PREFERRED_CONTACT_LABELS,
  PREFERRED_CONTACT_METHODS,
} from '@vento/shared'
import { html, raw } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import type { SheetPalette } from '@/documents/price-sheet-view'
import {
  brandRow,
  colour,
  LINK_OFF_ICON,
  type NeutralLink,
  type PageLogo,
  rootVars,
} from './page-frame'

// The public application form (design application-form.md §2–§3, decision 0046): one real HTML form
// that works with no JavaScript, made into one step at a time by `/apply.js`. Everything here is
// escaped by Hono's `html`; the only raw inserts are the fixed CSS, the icons and colours checked
// as #RRGGBB. The intro and declaration are escaped text kept with `white-space: pre-wrap`, never
// linked. The page never holds the ID number, a file or the prefilled name and phone (the script
// fetches those from /prefill), and never names Vento Real Estate.

type Html = HtmlEscapedString | Promise<HtmlEscapedString>

export type FormOption = { value: string; label: string; noSof?: boolean }

export type ContactRoute = { href: string; label: string; value: string }

export type FormPageView = {
  nonce: string
  /** The project's company, as on the PDF ("Victoria Gardens Dev. Ltd"). */
  company: string
  /** "Victoria Gardens Dev. Ltd · RC 1234567". */
  footer: string
  projectName: string
  palette: SheetPalette
  tagline: string | null
  logo: PageLogo | null
  form: FormSnapshot
  /** The company's email for the privacy notice, or null. */
  email: string | null
  interest: { types: FormOption[]; units: FormOption[]; plans: FormOption[] }
  /** What the link named, preselected with "Chosen for you by …". */
  chosen: { interest: string; plan: string } | null
  /** Source of funds is asked for the interest as the form stands (plan §2). */
  sourceOfFunds: boolean
  countries: { code: string; name: string; dial: string }[]
  today: string
  /** What the person sent, kept on a re-render (never the ID number or the files). */
  values: ApplicationValues
  errors: Partial<Record<string, string>>
  notice: 'too_big' | 'fault' | 'malformed' | null
  /** The page's script; the staff preview draws the long form without it. */
  script: boolean
}

export type ThanksView = {
  nonce: string
  company: string
  palette: SheetPalette
  tagline: string | null
  logo: PageLogo | null
  /** The applicant's name; only the first name is shown. */
  name: string
  /** "APP-0031"; null for the honeypot's thank-you (nothing was saved). */
  reference: string | null
  contact: ContactRoute[]
}

const CHECK_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#15172B" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`
const ERR_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="7" x2="12" y2="13"/><line x1="12" y1="17" x2="12" y2="17"/></svg>`

// Design §2: one 560 px column, 48 px controls, 16 px text, errors in --err with an icon and
// words, focus 3 px ink. `.js` is set by /apply.js before the form is parsed: steps after the
// first, the conditional parts and the no-JS-only lines hide at once, so nothing jumps.
const CSS = `*{box-sizing:border-box}html{color-scheme:light;scroll-padding-bottom:96px}body{margin:0;background:#fff;font:16px/1.5 var(--font);color:var(--ink)}h1,h2,p{margin:0}
:root{--edge:#6B7194;--err:#BE123C}a{color:inherit}
:focus-visible{outline:3px solid var(--ink);outline-offset:2px}.band :focus-visible,.btn.pri:focus-visible,.cf :focus-visible{outline-color:var(--bt)}
.band{background:var(--band);color:var(--bt);border-bottom:4px solid var(--accent);padding:24px 20px 28px}.band.edge{box-shadow:inset 0 -1px 0 var(--rule)}.in{max-width:560px;margin:0 auto}
.brand{display:flex;align-items:center;gap:12px}.plate{background:#fff;border-radius:10px;padding:8px 12px;min-height:48px;display:flex;align-items:center}.plate img{display:block}
.org{font-weight:600;overflow-wrap:anywhere}.tag{font-size:14px}.wordmark{font-weight:600;font-size:22px;line-height:1.2;overflow-wrap:anywhere}
.band h1{font-size:30px;line-height:1.15;font-weight:600;margin-top:24px;overflow-wrap:anywhere}.band .sub{margin-top:4px;overflow-wrap:anywhere}
main{max-width:600px;margin:0 auto;padding:24px 20px 96px}
.intro{background:var(--t1);border:1px solid var(--t3);border-radius:14px;padding:16px;display:grid;gap:8px}.pre{white-space:pre-wrap;overflow-wrap:anywhere}.intro .ready{font-weight:600}
.sum,.note{border-left:4px solid var(--err);background:#fff;padding:16px;margin-top:24px;border-radius:4px;box-shadow:inset 0 0 0 1px var(--rule)}.sum h2{font-size:18px;font-weight:600}.sum ul{margin:8px 0 0;padding-left:20px}.sum li{margin-top:4px}.sum a{display:inline;line-height:1.6;overflow-wrap:anywhere}
.info{background:var(--t1);border:1px solid var(--t3);border-radius:10px;padding:12px 16px;margin-bottom:24px}
form{margin-top:24px}fieldset{border:0;margin:0 0 40px;padding:0;min-width:0}
legend.st{font-size:22px;line-height:1.25;font-weight:600;padding:0;margin-bottom:24px}
.f{margin-bottom:24px;scroll-margin-bottom:96px}.f>label:not(.opt),.lbl{display:block;font-weight:600}.f>.opt{font-weight:600}.hint{color:var(--mu);font-size:14px;margin-top:4px}.only{color:var(--mu);font-size:14px;font-style:italic;margin-top:4px}
input[type=text],input[type=tel],input[type=email],input[type=date],select,textarea{display:block;width:100%;min-height:48px;margin-top:8px;padding:0 14px;border:1px solid var(--edge);border-radius:10px;font:16px var(--font);color:var(--ink);background:#fff}
textarea{min-height:96px;padding:12px 14px;resize:vertical}
[aria-invalid=true]{border-color:var(--err);box-shadow:inset 0 0 0 1px var(--err)}
.err{display:flex;gap:6px;align-items:flex-start;color:var(--err);font-size:14px;font-weight:600;margin-top:8px}.err svg{flex:none;margin-top:2px}.err[hidden]{display:none}
.ph{display:flex;gap:8px}.ph select{width:120px;flex:none}
fieldset.grp{border:0;padding:0;margin:0}fieldset.grp legend{font-weight:600;padding:0}
.opt{display:flex;align-items:center;gap:12px;min-height:48px;margin-top:12px;padding:0 14px;border:1px solid var(--edge);border-radius:10px;cursor:pointer}.opt input{width:24px;height:24px;margin:0;accent-color:var(--ink);flex:none}
.decl{background:var(--t1);border:1px solid var(--t3);border-radius:14px;padding:16px;font-size:15px;line-height:1.55;margin-bottom:24px}
.priv{color:var(--mu);font-size:14px;margin-bottom:16px}
input[type=file]{display:block;margin-top:8px;max-width:100%;font:16px var(--font)}
.fw .fbtn,.fstate{display:none}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:10px;font:600 16px var(--font);border:1px solid var(--edge);background:#fff;color:var(--ink);cursor:pointer;text-decoration:none}
.btn.pri{background:var(--band);color:var(--bt);border-color:var(--band);width:100%}.edge .btn.pri{background:var(--ink);color:#fff;border-color:var(--ink)}
.tbtn{background:none;border:0;padding:0 4px;min-height:44px;font:600 16px var(--font);color:var(--ink);text-decoration:underline;cursor:pointer}
.sendbar{height:4px;border-radius:999px;background:var(--rule);overflow:hidden;margin-bottom:8px}.sendbar i{display:block;height:100%;width:0;background:var(--accent)}.sendbar[hidden],.note[hidden],.hint[hidden],.btn[hidden],.info[hidden]{display:none}
.hp{position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.prog,.nav,.off{display:none}
.ft{max-width:600px;margin:0 auto;padding:0 20px 24px;font-size:13px;color:var(--mu)}
.js .step:not(.cur),.js .cond:not(.on),.js .only,.js .nojs,.js .intro.gone{display:none}
.js .prog{display:block;margin-bottom:8px}.js .prog p{font-size:14px;font-weight:600;color:var(--mu)}.bar{height:4px;border-radius:999px;background:var(--rule);margin-top:6px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent);width:0;transition:width .2s}
.js .nav{display:flex;gap:12px;position:sticky;bottom:0;background:#fff;border-top:1px solid var(--rule);padding:12px 20px calc(12px + env(safe-area-inset-bottom));margin:0 -20px}.nav .back{width:30%}.nav .pri{flex:1;width:auto}
.js .off.on{display:block;position:fixed;top:0;left:0;right:0;z-index:20;background:var(--t1);border-bottom:1px solid var(--t3);padding:8px 20px;font-size:14px;text-align:center}
.js .fw{position:relative;margin-top:8px}.js .fbtn{display:flex;gap:8px;align-items:center;justify-content:center;width:100%}.js .fw input[type=file]{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}.js .fw:focus-within .fbtn{outline:3px solid var(--ink);outline-offset:2px}.js .fw.has{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);margin:0}.js .fw.has .fbtn{display:none}.js .datehint{display:none}.js.nodate .datehint{display:block}
.js .fstate.on{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;margin-top:8px}.fstate img{width:56px;height:56px;object-fit:cover;border-radius:8px;border:1px solid var(--rule)}.fstate .nm{flex:1;min-width:0;font-size:14px;overflow-wrap:anywhere}.fstate .acts{display:flex;gap:16px;width:100%}
main.gone{min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;font-size:18px;padding:24px 20px}main.gone a{display:inline-flex;align-items:center;min-height:44px;text-decoration:underline;text-underline-offset:3px}main.gone .hint{font-size:16px}
@media(min-width:640px){.band{padding:32px}.band h1{font-size:36px}main{padding:32px 32px 48px}.ft{padding:0 32px 24px}.btn.pri{width:auto;min-width:200px}.js .nav{position:static;border:0;padding:0;margin:0;justify-content:space-between}.nav .back,.nav .pri{min-width:160px;width:auto;flex:none}.nav .next{margin-left:auto}}
@media(prefers-reduced-motion:reduce){.bar i{transition:none}}`

// Thank-you (design §3): the band with the brand only, a check, the first name, the reference.
const THANKS_CSS = `.done{max-width:560px;margin:48px auto 0;padding:0 20px 48px;text-align:center}.tick{width:48px;height:48px;border-radius:50%;background:var(--t2);display:flex;align-items:center;justify-content:center;margin:0 auto 16px}
.done h1{font-size:30px;line-height:1.2;font-weight:600}.done .body{font-size:18px;margin-top:8px}.done .ref{font-size:14px;color:var(--mu);margin-top:12px;font-variant-numeric:tabular-nums;text-wrap:balance}
.q{margin-top:32px;font-weight:600;text-align:left}.cf{background:var(--band);color:var(--bt);border-radius:14px;padding:12px 20px;margin-top:8px;display:grid;text-align:left}.cf.edge{outline:1px solid var(--rule)}.cf a{display:flex;align-items:center;min-height:44px;text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere}
.band.short{padding:24px 20px}@media(min-width:640px){.done h1{font-size:36px}.cf{display:flex;flex-wrap:wrap;column-gap:28px}}`

function head(title: string, nonce: string, palette: SheetPalette, css: string) {
  return html`<!doctype html>
<html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="only light">
<meta name="theme-color" content="${colour(palette.band, '#1E2235')}">
<style nonce="${nonce}">${raw(rootVars(palette))}
${raw(css)}</style></head>`
}

// Fields -----------------------------------------------------------------------------------------

type Ctx = { v: ApplicationValues; errors: Partial<Record<string, string>>; company: boolean }

const value = (c: Ctx, key: string) => c.v[key] ?? ''

/** The control's ARIA: its hint and its error, and aria-invalid while it has one. */
function aria(c: Ctx, key: string, hint: boolean) {
  const ids = [hint ? `${key}-hint` : '', `${key}-err`].filter(Boolean).join(' ')
  return html` aria-describedby="${ids}"${c.errors[key] ? raw(' aria-invalid="true"') : ''}`
}

function errorLine(c: Ctx, key: string) {
  const message = c.errors[key]
  return html`<p class="err" id="${key}-err"${message ? '' : raw(' hidden')}>${raw(ERR_ICON)}<span>${message ?? ''}</span></p>`
}

type FieldOptions = {
  hint?: string
  /** A class on the hint (`datehint`: shown only where the browser has no date picker). */
  hintClass?: string
  /** A condition the script follows ("company", "passport"…); without JS the "Only if" line shows. */
  when?: string
  only?: string
  /** The label as a company reads it, swapped by the script when "A company" is chosen. */
  companyLabel?: string
}

function wrap(c: Ctx, key: string, label: string, control: Html, o: FieldOptions = {}) {
  const shown = o.companyLabel && c.company ? o.companyLabel : label
  const swap = o.companyLabel
    ? html` data-label="${label}" data-label-company="${o.companyLabel}"`
    : ''
  return html`<div class="f${o.when ? ' cond' : ''}" id="f-${key}"${o.when ? html` data-when="${o.when}"` : ''}><label for="${key}"${swap}>${shown}</label>${o.hint ? html`<p class="hint${o.hintClass ? ` ${o.hintClass}` : ''}" id="${key}-hint">${o.hint}</p>` : ''}${o.only ? html`<p class="only">${o.only}</p>` : ''}${control}${errorLine(c, key)}</div>`
}

function text(c: Ctx, key: string, label: string, attrs: string, o: FieldOptions = {}) {
  const control = html`<input type="text" id="${key}" name="${key}" value="${value(c, key)}"${raw(attrs ? ` ${attrs}` : '')}${aria(c, key, Boolean(o.hint))}>`
  return wrap(c, key, label, control, o)
}

function area(c: Ctx, key: string, label: string, attrs: string, o: FieldOptions = {}) {
  const control = html`<textarea id="${key}" name="${key}"${raw(attrs ? ` ${attrs}` : '')}${aria(c, key, Boolean(o.hint))}>${value(c, key)}</textarea>`
  return wrap(c, key, label, control, o)
}

function options(list: readonly FormOption[], selected: string) {
  return list.map(
    (o) =>
      html`<option value="${o.value}"${o.value === selected ? raw(' selected') : ''}${o.noSof ? raw(' data-nosof') : ''}>${o.label}</option>`,
  )
}

function select(
  c: Ctx,
  key: string,
  label: string,
  list: readonly FormOption[],
  o: FieldOptions & { attrs?: string; first?: string; selected?: string } = {},
) {
  const selected = c.v[key] ?? o.selected ?? ''
  const first = o.first === undefined ? '' : html`<option value="">${o.first}</option>`
  const control = html`<select id="${key}" name="${key}"${raw(o.attrs ? ` ${o.attrs}` : '')}${aria(c, key, Boolean(o.hint))}>${first}${options(list, selected)}</select>`
  return wrap(c, key, label, control, o)
}

/** Radio rows in their own fieldset (design §2): 48 px rows, the error under the group. */
function radios(
  c: Ctx,
  key: string,
  legend: string,
  list: readonly FormOption[],
  o: FieldOptions & { checked?: string } = {},
) {
  const current = c.v[key] ?? o.checked ?? ''
  const rows = list.map(
    (r) =>
      html`<label class="opt"><input type="radio" name="${key}" value="${r.value}"${r.value === current ? raw(' checked') : ''}${aria(c, key, Boolean(o.hint))}>${r.label}</label>`,
  )
  return html`<div class="f${o.when ? ' cond' : ''}" id="f-${key}"${o.when ? html` data-when="${o.when}"` : ''}><fieldset class="grp" id="${key}"><legend>${legend}</legend>${o.hint ? html`<p class="hint" id="${key}-hint">${o.hint}</p>` : ''}${rows}</fieldset>${errorLine(c, key)}</div>`
}

function fileField(
  c: Ctx,
  key: string,
  label: string,
  accept: string,
  cac: boolean,
  o: FieldOptions,
) {
  const hint = cac ? P.photo.hintCac : P.photo.hint
  const control = html`<div class="fw"><input type="file" id="${key}" name="${key}" accept="${accept}"${aria(c, key, true)}><span class="fbtn btn" aria-hidden="true">${cac ? P.photo.chooseCac : P.photo.choose}</span></div><div class="fstate" id="${key}-state"></div>`
  return wrap(c, key, label, control, { ...o, hint: o.hint ? `${o.hint} ${hint}` : hint })
}

function phone(c: Ctx, countries: FormPageView['countries']) {
  const code = c.v.phoneCode ?? '234'
  // Several countries share a code (+1): the first one with it is selected, which dials the same.
  const at = Math.max(
    0,
    countries.findIndex((k) => k.dial === code),
  )
  const codes = countries.map(
    (k, i) =>
      html`<option value="${k.dial}"${i === at ? raw(' selected') : ''}>${k.code} +${k.dial}</option>`,
  )
  const control = html`<div class="ph"><select name="phoneCode" aria-label="Country code" autocomplete="tel-country-code">${codes}</select><input type="tel" id="phone" name="phone" inputmode="tel" autocomplete="tel-national" value="${value(c, 'phone')}"${aria(c, 'phone', false)}></div>`
  return wrap(c, 'phone', 'Phone', control, { companyLabel: 'Contact phone' })
}

// Steps ------------------------------------------------------------------------------------------

type StepKey = 'about' | 'id' | 'funds' | 'public_office' | 'more' | 'interest' | 'declaration'

/** A step's title as the person reads it; a company's step 2 is its director's ID. */
function stepTitle(key: StepKey, company: boolean): Html {
  const title = STEP_TITLES[key]
  if (key !== 'id') return html`<span class="tt">${title}</span>`
  return html`<span class="tt" data-label="${title}" data-label-company="${COMPANY_ID_TITLE}">${company ? COMPANY_ID_TITLE : title}</span>`
}

const COMPANY_ID_TITLE = 'The director’s ID'

const STEP_TITLES: Record<StepKey, string> = {
  about: 'About you',
  id: 'Your ID',
  funds: 'Work and funds',
  public_office: 'Public office',
  more: 'More about you',
  interest: 'What you’re interested in',
  declaration: 'Declaration',
}

const KINDS: FormOption[] = [
  { value: 'individual', label: 'An individual' },
  { value: 'company', label: 'A company' },
]
const ID_TYPES: FormOption[] = [
  { value: 'nin', label: 'NIN' },
  { value: 'passport', label: 'International passport' },
  { value: 'drivers_licence', label: 'Driver’s licence' },
]
const YES_NO: FormOption[] = [
  { value: 'no', label: 'No' },
  { value: 'yes', label: 'Yes' },
]
const SOURCES = KYC_SOURCES_OF_FUNDS.map((s) => ({
  value: s,
  label: KYC_SOURCE_OF_FUNDS_LABELS[s],
}))
const PREFERRED = PREFERRED_CONTACT_METHODS.map((m) => ({
  value: m,
  label: PREFERRED_CONTACT_LABELS[m],
}))
const HEARD = HEARD_FROM_SOURCES.map((s) => ({ value: s, label: HEARD_FROM_LABELS[s] }))

const ID_NUMBER_LABELS: Record<string, string> = {
  nin: 'NIN (11 digits)',
  passport: 'Passport number',
  drivers_licence: 'Driver’s licence number',
}

function aboutStep(c: Ctx, view: FormPageView) {
  const countries = view.countries.map((k) => ({ value: k.code, label: k.name }))
  return html`${radios(c, 'kind', 'I’m applying as', KINDS, { checked: 'individual' })}
${text(c, 'name', 'Full name', 'autocomplete="name"', { companyLabel: 'Company name' })}
${text(c, 'rcNumber', 'RC number', 'autocomplete="off"', { hint: 'On your CAC certificate', when: 'company', only: 'Only if you’re applying as a company' })}
${text(c, 'directorName', 'Director’s full name', 'autocomplete="off"', { hint: 'The director who will sign. Their ID goes in the next step.', when: 'company', only: 'Only if you’re applying as a company' })}
${fileField(c, 'cacFile', 'CAC certificate', 'image/jpeg,application/pdf', true, { when: 'company', only: 'Only if you’re applying as a company' })}
${phone(c, view.countries)}
${wrap(c, 'email', 'Email (optional)', html`<input type="email" id="email" name="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" value="${value(c, 'email')}"${aria(c, 'email', false)}>`, { companyLabel: 'Contact email (optional)' })}
${select(c, 'country', 'Country of residence', countries, { attrs: 'autocomplete="country"', selected: 'NG', companyLabel: 'Country the company is based in' })}
${area(c, 'address', 'Home address', 'autocomplete="street-address" rows="3"', { hint: 'Where you live now', companyLabel: 'Company address' })}`
}

function idStep(c: Ctx, view: FormPageView, reask: boolean) {
  const countries = view.countries.map((k) => ({ value: k.code, label: k.name }))
  const type = c.v.idType ?? ''
  const numberLabel = ID_NUMBER_LABELS[type] ?? 'ID number'
  const inputmode = type === 'nin' ? 'inputmode="numeric"' : 'autocapitalize="characters"'
  return html`${reask ? html`<p class="info">${APPLICATION_WORDS.idAgainNoScript}</p>` : ''}
${radios(c, 'idType', 'ID type', ID_TYPES)}
${select(c, 'idIssuingCountry', 'Issuing country', countries, { first: 'Choose a country', when: 'passport', only: 'Only if you chose International passport' })}
${wrap(c, 'idNumber', numberLabel, html`<input type="text" id="idNumber" name="idNumber" value="" autocomplete="off" spellcheck="false" ${raw(inputmode)}${aria(c, 'idNumber', false)}>`)}
${wrap(c, 'idExpiresOn', 'Expiry date', html`<input type="date" id="idExpiresOn" name="idExpiresOn" min="${view.today}" value="${value(c, 'idExpiresOn')}"${aria(c, 'idExpiresOn', true)}>`, { hint: 'If there’s no date picker, write it as YYYY-MM-DD.', hintClass: 'datehint', when: 'expires', only: 'Only for a passport or driver’s licence' })}
${fileField(c, 'idScanFile', 'Photo of your ID', 'image/jpeg', false, { hint: 'A clear photo of the page with your photo and number. A passport’s photo page, or the front of your licence or NIN slip.', companyLabel: 'Photo of the director’s ID' })}`
}

function fundsStep(c: Ctx, view: FormPageView) {
  const sof = html`<div class="sof"${view.sourceOfFunds ? '' : raw(' hidden')}>${select(c, 'sourceOfFunds', 'Where will the money for this purchase come from?', SOURCES, { first: 'Choose one' })}
${area(c, 'sourceOfFundsNote', 'Tell us a little more', 'rows="3"', { when: 'sof_other', only: 'Only if you chose Other' })}</div>`
  return html`${text(c, 'occupation', 'Occupation', 'autocomplete="organization-title"', { when: 'individual', only: 'Only if you’re applying as an individual' })}
${sof}`
}

function publicOfficeStep(c: Ctx) {
  return html`${radios(c, 'pep', 'Do you, or does a close relative or business partner, hold a senior public role?', YES_NO, { hint: 'For example a minister, governor, legislator, judge, senior civil servant, military officer or head of a state company. This is a standard legal check. Saying yes doesn’t stop your application.' })}
${area(c, 'pepNote', 'Which role, and who holds it?', 'rows="3"', { when: 'pep_yes', only: 'Only if you answered Yes' })}`
}

function moreStep(c: Ctx, form: FormSnapshot) {
  const q = form.questions
  const opt = (label: string) => `${label} (optional)`
  const tel = 'inputmode="tel" autocomplete="off"'
  const parts: Html[] = []
  if (q.nextOfKin) {
    parts.push(html`${text(c, 'nextOfKinName', opt('Next of kin: full name'), 'autocomplete="off"')}
${text(c, 'nextOfKinRelationship', opt('Next of kin: relationship to you'), 'autocomplete="off"')}
${wrap(c, 'nextOfKinPhone', opt('Next of kin: phone'), html`<input type="tel" id="nextOfKinPhone" name="nextOfKinPhone" ${raw(tel)} value="${value(c, 'nextOfKinPhone')}"${aria(c, 'nextOfKinPhone', true)}>`, { hint: 'With the country code if it isn’t a Nigerian number' })}`)
  }
  if (q.employer) {
    parts.push(html`${text(c, 'employerName', opt('Employer’s name'), 'autocomplete="organization"')}
${area(c, 'employerAddress', opt('Employer’s address'), 'rows="3"')}`)
  }
  if (q.preferredContact) {
    parts.push(radios(c, 'preferredContact', opt('Preferred contact method'), PREFERRED))
  }
  if (q.heardFrom) {
    parts.push(html`${select(c, 'heardFrom', opt('How did you hear about us?'), HEARD, { first: 'Choose one' })}
${text(c, 'heardFromNote', opt('Tell us where'), 'autocomplete="off"', { when: 'heard_other', only: 'Only if you chose Other' })}`)
  }
  if (q.jointApplicant) {
    parts.push(html`<p class="info">${APPLICATION_WORDS.jointNote}</p>
${text(c, 'jointName', opt('Joint applicant: full name'), 'autocomplete="off"')}
${text(c, 'jointRelationship', opt('Joint applicant: relationship to you'), 'autocomplete="off"')}
${wrap(c, 'jointPhone', opt('Joint applicant: phone'), html`<input type="tel" id="jointPhone" name="jointPhone" ${raw(tel)} value="${value(c, 'jointPhone')}"${aria(c, 'jointPhone', true)}>`, { hint: 'With the country code if it isn’t a Nigerian number' })}
${wrap(c, 'jointEmail', opt('Joint applicant: email'), html`<input type="email" id="jointEmail" name="jointEmail" autocapitalize="none" autocorrect="off" spellcheck="false" value="${value(c, 'jointEmail')}"${aria(c, 'jointEmail', false)}>`)}`)
  }
  return html`${parts}`
}

function interestStep(c: Ctx, view: FormPageView, fundsStep: number | null) {
  const i = view.interest
  const chosenInterest = view.chosen?.interest ?? ''
  const selected = c.v.interest ?? chosenInterest
  const groups = [
    i.types.length
      ? html`<optgroup label="Home types">${options(i.types, selected)}</optgroup>`
      : '',
    i.units.length ? html`<optgroup label="Units">${options(i.units, selected)}</optgroup>` : '',
  ]
  const interest = wrap(
    c,
    'interest',
    'Unit or home type',
    html`<select id="interest" name="interest"${aria(c, 'interest', false)}><option value="">${P.notSure}</option>${groups}</select>`,
  )
  const plan = select(c, 'planTemplateId', 'Payment plan', i.plans, {
    first: P.notSure,
    selected: view.chosen?.plan ?? '',
  })
  const chosen = view.chosen ? html`<p class="info">${P.chosenForYou(view.company)}</p>` : ''
  // The script shows this when a choice here makes source of funds needed (design §2 step 3).
  const more =
    fundsStep === null
      ? ''
      : html`<div class="info sofmore" hidden><p>${P.oneMore}</p><button type="button" class="tbtn" data-goto="${fundsStep}">${P.goToFunds(fundsStep)}</button></div>`
  return html`${chosen}${interest}${plan}${more}`
}

function declarationStep(c: Ctx, view: FormPageView) {
  const tick = c.v.declarationConfirmed === 'on'
  return html`<div class="decl pre">${view.form.declaration}</div>
<div class="f" id="f-declarationConfirmed"><label class="opt"><input type="checkbox" id="declarationConfirmed" name="declarationConfirmed"${tick ? raw(' checked') : ''}${aria(c, 'declarationConfirmed', false)}>${APPLICATION_WORDS.confirmTick}</label>${errorLine(c, 'declarationConfirmed')}</div>
${text(c, 'declarationName', APPLICATION_WORDS.typeFullName, 'autocomplete="name"', { hint: 'This is your signature. The date you submit is recorded with it.' })}
<p class="priv">${applicationPrivacyNotice(view.company, view.email)}</p>
<button type="submit" class="btn pri nojs">${P.submit}</button>`
}

/** The steps this form asks, in order: More about you only when a question is on (design §2). */
export function formSteps(form: FormSnapshot): StepKey[] {
  const more = Object.values(form.questions).some(Boolean)
  return [
    'about',
    'id',
    'funds',
    'public_office',
    ...(more ? ['more' as const] : []),
    'interest',
    'declaration',
  ]
}

function summary(c: Ctx, labels: Record<string, string>) {
  const keys = APPLICATION_FIELD_ORDER.filter((k) => c.errors[k])
  if (keys.length === 0) return ''
  const items = keys.map(
    (k) => html`<li><a href="#${k}">${labels[k] ?? 'Answer'}: ${c.errors[k] ?? ''}</a></li>`,
  )
  return html`<div class="sum" role="alert" id="sum" tabindex="-1"><h2>${P.checkAnswers(keys.length)}</h2><ul>${items}</ul></div>`
}

/** Field names for the summary's links ("Email: Enter an email address…"). */
const SUMMARY_LABELS: Record<string, string> = {
  kind: 'Applying as',
  name: 'Name',
  rcNumber: 'RC number',
  directorName: 'Director',
  cacFile: 'CAC certificate',
  phone: 'Phone',
  email: 'Email',
  country: 'Country',
  address: 'Address',
  idType: 'ID type',
  idIssuingCountry: 'Issuing country',
  idNumber: 'ID number',
  idExpiresOn: 'Expiry date',
  idScanFile: 'Photo of your ID',
  occupation: 'Occupation',
  sourceOfFunds: 'Source of funds',
  sourceOfFundsNote: 'Source of funds',
  pep: 'Public office',
  pepNote: 'Public office',
  nextOfKinName: 'Next of kin',
  nextOfKinRelationship: 'Next of kin',
  nextOfKinPhone: 'Next of kin',
  employerName: 'Employer',
  employerAddress: 'Employer',
  preferredContact: 'Preferred contact',
  heardFrom: 'How you heard about us',
  heardFromNote: 'How you heard about us',
  jointName: 'Joint applicant',
  jointRelationship: 'Joint applicant',
  jointPhone: 'Joint applicant',
  jointEmail: 'Joint applicant',
  interest: 'Interest',
  planTemplateId: 'Payment plan',
  declarationConfirmed: 'Declaration',
  declarationName: 'Signature',
}

function band(
  view: Pick<FormPageView, 'palette' | 'company' | 'tagline' | 'logo'>,
  inner: Html,
  short = false,
) {
  const edge = view.palette.bandNeedsEdge ? ' edge' : ''
  return html`<header class="band${edge}${short ? ' short' : ''}"><div class="in">${brandRow({ name: view.company, tagline: view.tagline }, view.logo, { width: 150, height: 48 })}${inner}</div></header>`
}

/** The form page: the long form, which the script turns into steps. */
export function renderFormPage(view: FormPageView): string {
  const c: Ctx = { v: view.values, errors: view.errors, company: view.values.kind === 'company' }
  const steps = formSteps(view.form)
  const fundsAt = steps.indexOf('funds') + 1
  const reask = Object.keys(view.errors).length > 0
  const body: Record<StepKey, () => Html> = {
    about: () => aboutStep(c, view),
    id: () => idStep(c, view, reask),
    funds: () => fundsStep(c, view),
    public_office: () => publicOfficeStep(c),
    more: () => moreStep(c, view.form),
    interest: () => interestStep(c, view, fundsAt),
    declaration: () => declarationStep(c, view),
  }
  const fieldsets = steps.map(
    (key, i) =>
      html`<fieldset class="step${i === 0 ? ' cur' : ''}" id="step-${i + 1}" data-step="${key}"><legend class="st" tabindex="-1"><span class="only">${i + 1} · </span>${stepTitle(key, c.company)}</legend>${body[key]()}</fieldset>`,
  )
  const notice =
    view.notice === 'too_big'
      ? html`<p class="note" role="alert">${P.tooBig}</p>`
      : view.notice === 'fault'
        ? html`<p class="note" role="alert">${P.serverFault}</p>`
        : view.notice === 'malformed'
          ? html`<p class="note" role="alert">${P.malformed}</p>`
          : ''
  const intro = html`<section class="intro" aria-label="Before you start">${view.form.intro ? html`<p class="pre">${view.form.intro}</p>` : ''}<p class="ready">${APPLICATION_WORDS.haveIdReady}</p></section>`
  const script = view.script ? html`<script src="/apply.js"></script>` : ''
  const edge = view.palette.bandNeedsEdge ? ' class="edge"' : ''
  // The thank-you's CSS rides along: the script swaps its body in without a new page.
  const css = `${CSS}\n${THANKS_CSS}`
  return String(html`${head(APPLICATION_WORDS.title(view.company), view.nonce, view.palette, css)}<body${raw(edge)}>
${band(view, html`<h1>${P.h1}</h1><p class="sub">${view.projectName}</p>`)}
<p class="off" role="status">${P.offline}</p>
<main>${intro}${script}${notice}${summary(c, SUMMARY_LABELS)}
<form method="post" enctype="multipart/form-data" novalidate data-steps="${steps.length}" data-company="${view.company}">
<div class="prog" role="progressbar" aria-label="Application progress" aria-valuemin="1" aria-valuemax="${steps.length}" aria-valuenow="1" aria-valuetext="${P.progress(1, steps.length)}: ${STEP_TITLES.about}"><p>${P.progress(1, steps.length)}</p><div class="bar"><i></i></div></div>
<p class="vh" aria-live="polite" id="live"></p>
${fieldsets}
<div class="hp" aria-hidden="true"><label for="${APPLICATION_HONEYPOT}">Leave this empty</label><input type="text" id="${APPLICATION_HONEYPOT}" name="${APPLICATION_HONEYPOT}" tabindex="-1" autocomplete="off"></div>
<div class="nav"><button type="button" class="btn back" hidden>${P.back}</button><button type="button" class="btn pri next">${P.next}</button></div>
</form></main>
<footer class="ft">${view.footer}</footer></body></html>`)
}

function contactBar(view: ThanksView) {
  if (view.contact.length === 0) return ''
  const edge = view.palette.bandNeedsEdge ? ' edge' : ''
  const links = view.contact.map(
    (r) =>
      html`<a href="${r.href}"${r.href.startsWith('https://') ? raw(' rel="noopener noreferrer"') : ''}>${r.label}: ${r.value}</a>`,
  )
  return html`<p class="q">${P.questions}</p><nav class="cf${edge}" aria-label="Contact">${links}</nav>`
}

/** The thank-you's body: the no-JS answer's body and the fragment the script swaps in. */
export function renderThanksBody(view: ThanksView): string {
  const ref = view.reference ? html`<p class="ref">${P.reference(view.reference)}</p>` : ''
  return String(html`${band(view, html``, true)}
<main class="done"><div class="tick">${raw(CHECK_ICON)}</div><h1 tabindex="-1">${P.thanksHeading(view.name)}</h1><p class="body">${P.thanksBody(view.company)}</p>${ref}${contactBar(view)}</main>`)
}

export function renderThanksPage(view: ThanksView): string {
  const edge = view.palette.bandNeedsEdge ? ' class="edge"' : ''
  return String(html`${head(P.thanksTitle(view.company), view.nonce, view.palette, `${CSS}\n${THANKS_CSS}`)}<body${raw(edge)}>
${raw(renderThanksBody(view))}</body></html>`)
}

/**
 * The used-link page's body as the script swaps it in (design §4), styled by the form's CSS: the
 * icon, the sentence and the way on. Focus goes to the sentence.
 */
export function renderGoneBody(message: string, link?: NeutralLink): string {
  const rel = link?.external ? raw(' rel="noopener noreferrer"') : ''
  return String(
    html`<main class="gone">${raw(LINK_OFF_ICON)}<p tabindex="-1">${message}</p>${link ? html`<a href="${link.href}"${rel}>${link.label}</a>` : ''}</main>`,
  )
}

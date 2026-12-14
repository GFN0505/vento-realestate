import {
  APPLICATION_FIELD_ORDER,
  APPLICATION_QUESTIONS,
  applicationSubmissionFor,
  brandColours,
  checkApplication,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { paletteOf } from '@/documents/price-sheet-view'
import { DEFAULT_FORM_OPTIONS, snapshotOf } from '@/modules/sales/applications/form-options.service'
import { countryOptions } from '@/modules/sales/applications/public-model'
import { type FormPageView, renderFormPage, renderThanksBody } from './application-html'

// The page and the checks agree on every field's name (plan §14 risk 9): a field the page draws
// under one name and the checks read under another would be refused forever.

const ALL_ON = Object.fromEntries(APPLICATION_QUESTIONS.map((q) => [q, true])) as Record<
  (typeof APPLICATION_QUESTIONS)[number],
  boolean
>

function page(overrides: Partial<FormPageView> = {}): string {
  return renderFormPage({
    nonce: 'n',
    company: 'Victoria Gardens Dev. Ltd',
    footer: 'Victoria Gardens Dev. Ltd · RC 1234567',
    projectName: 'Victoria Gardens Phase 2',
    palette: paletteOf(brandColours('#14532D', '#F5B700')),
    tagline: null,
    logo: null,
    form: snapshotOf({ ...DEFAULT_FORM_OPTIONS, questions: ALL_ON }),
    email: null,
    interest: {
      types: [{ value: 'type:x', label: '3-bed terrace' }],
      units: [{ value: 'unit:y', label: 'A-14 · 3-bed terrace' }],
      plans: [{ value: 'p', label: '24 months' }],
    },
    chosen: null,
    sourceOfFunds: true,
    countries: countryOptions(),
    today: '2026-12-14',
    values: {},
    errors: {},
    notice: null,
    script: true,
    ...overrides,
  })
}

const namesIn = (html: string) =>
  new Set([...html.matchAll(/\sname="([A-Za-z]+)"/g)].map((m) => m[1] ?? ''))

describe('the form page and the shared checks', () => {
  it('draws every field the checks read, under the same name, and nothing else', () => {
    const names = namesIn(page())
    for (const key of APPLICATION_FIELD_ORDER) expect(names, key).toContain(key)
    const extra = [...names].filter(
      (n) => !(APPLICATION_FIELD_ORDER as readonly string[]).includes(n),
    )
    // The phone's country code and the honeypot; the meta tags are not fields.
    expect(extra.sort()).toEqual(['phoneCode', 'robots', 'viewport', 'website'])
  })

  it('every key the checks or the schema can name has an error line on the page', () => {
    const html = page()
    for (const key of APPLICATION_FIELD_ORDER) expect(html, key).toContain(`id="${key}-err"`)
    const rules = { questions: ALL_ON, sourceOfFundsRequired: true, today: '2026-12-14' }
    const errors = checkApplication({ kind: 'company', idType: 'passport', pep: 'yes' }, rules)
    for (const key of Object.keys(errors)) expect(html).toContain(`id="${key}-err"`)
    const parsed = applicationSubmissionFor(rules).safeParse({})
    expect(parsed.success).toBe(false)
  })

  it('escapes what staff typed and never draws an ID number back', () => {
    const html = page({
      form: snapshotOf({ ...DEFAULT_FORM_OPTIONS, intro: '<b>hi</b> https://x.example' }),
      values: { idNumber: '70123456789', name: '"><script>' },
      errors: { name: 'Enter your full name' },
    })
    expect(html).toContain('&lt;b&gt;hi&lt;/b&gt;')
    expect(html).not.toContain('70123456789')
    expect(html).not.toContain('"><script>')
    expect(html).toContain('Check 1 answer')
  })

  it('the thank-you names the first name and the reference only', () => {
    const body = renderThanksBody({
      nonce: 'n',
      company: 'Victoria Gardens Dev. Ltd',
      palette: paletteOf(brandColours('#14532D', '#F5B700')),
      tagline: null,
      logo: null,
      name: 'Adaeze Okonkwo',
      reference: 'APP-0031',
      contact: [],
    })
    expect(body).toContain('Thank you, Adaeze.')
    expect(body).toContain('Your reference is APP-0031.')
    expect(body).not.toContain('Okonkwo')
  })
})

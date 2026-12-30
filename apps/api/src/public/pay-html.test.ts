import { describe, expect, it } from 'vitest'
import { type PayPageView, renderPayPage, renderResultPage } from './pay-html'

// Finance slice 12 PR 2: the pay page's HTML on its own. The inline script keeps the Pay
// button's amount in step with the field; every value from the database or the buyer is escaped.

const view: PayPageView = {
  nonce: 'n0nce',
  palette: { band: '#000000' } as unknown as PayPageView['palette'],
  company: 'Victoria Gardens Dev. Ltd',
  tagline: null,
  logo: null,
  saleLine: 'SUB-0142 · Unit C-09 · Victoria Gardens',
  lead: 'Due now ₦2,479,167.00',
  value: '2479167.00',
  buttonAmount: '2479167.00',
  max: '12400000.00',
  error: null,
  action: '/pay/abcDEF0123456789abcdef',
  banks: [],
  narration: 'Use SUB-0142 as the narration.',
}

/** Runs the page's own script against a two-element document; returns "type into the field". */
function typing() {
  const script = /<script nonce="n0nce">([\s\S]*?)<\/script>/.exec(renderPayPage(view))?.[1]
  if (!script) throw new Error('no script')
  let listener = () => {}
  const field = {
    value: '',
    addEventListener: (_: string, fn: () => void) => {
      listener = fn
    },
  }
  const button = { textContent: '' }
  new Function('document', script)({
    getElementById: (id: string) => (id === 'amount' ? field : button),
  })
  return (value: string) => {
    field.value = value
    listener()
    return button.textContent
  }
}

describe('the Pay button follows the amount field', () => {
  it.each([
    ['100', 'Pay ₦100.00'],
    ['1,250,000.5', 'Pay ₦1,250,000.50'],
    ['₦2479167.00', 'Pay ₦2,479,167.00'],
    ['000123', 'Pay ₦123.00'],
    ['999999999999.99', 'Pay ₦999,999,999,999.99'],
    ['', 'Pay'],
    ['abc', 'Pay'],
    ['100.001', 'Pay'],
    ['1.2.3', 'Pay'],
  ])('typing %j shows %j', (typed, label) => {
    expect(typing()(typed)).toBe(label)
  })
})

describe('escaping', () => {
  it('draws a typed value and a company name as text, never as markup', () => {
    const evil = '"><script>x()</script>'
    const html = renderPayPage({ ...view, company: evil, value: evil, error: evil })
    expect(html).not.toContain('<script>x()')
    expect(html).toContain('&lt;script&gt;x()')
    const result = renderResultPage({ ...view, title: evil, message: evil, retry: null })
    expect(result).not.toContain('<script>x()')
    expect(result).not.toContain('Try again')
  })
})

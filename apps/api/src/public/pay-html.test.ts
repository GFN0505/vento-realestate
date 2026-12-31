import { groupedAmount, readPayAmount } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { PAY_SCRIPT, type PayPageView, renderPayPage, renderResultPage } from './pay-html'

// Finance slice 12 PR 2: the pay page's HTML on its own. The inline script keeps the Pay
// button's amount in step with the field by the server's own reading rule; every value from the
// database or the buyer is escaped; the error state is announced and focused; transfer details
// are labelled rows with Copy.

const view: PayPageView = {
  nonce: 'n0nce',
  palette: { band: '#000000', bandNeedsEdge: false } as unknown as PayPageView['palette'],
  company: 'Victoria Gardens Dev. Ltd',
  tagline: null,
  logo: null,
  contact: [],
  footer: 'Victoria Gardens Dev. Ltd · RC 1234567',
  saleLine: 'SUB-0142 · Unit C-09 · Victoria Gardens',
  leadLabel: 'Due now',
  leadAmount: '₦2,479,167.00',
  form: {
    value: '2,479,167.00',
    buttonAmount: '2479167.00',
    min: '100.00',
    max: '12400000.00',
    error: null,
    action: '/pay/abcDEF0123456789abcdef',
  },
  banks: [],
  narration: 'SUB-0142',
}

// The view's form, always set in these fixtures.
const form = view.form as NonNullable<PayPageView['form']>

type Listener = () => void

/** Runs the page's own script against a small fake document. */
function page(initial = '') {
  const on: Record<string, Listener> = {}
  const field = {
    value: initial,
    addEventListener: (name: string, fn: Listener) => {
      on[`field:${name}`] = fn
    },
  }
  const button = { textContent: 'server', disabled: false }
  const form = {
    addEventListener: (name: string, fn: Listener) => {
      on[`form:${name}`] = fn
    },
  }
  const win = {
    addEventListener: (name: string, fn: Listener) => {
      on[`window:${name}`] = fn
    },
  }
  const document = {
    getElementById: (id: string) =>
      id === 'amount' ? field : id === 'pay' ? button : id === 'payform' ? form : null,
    querySelectorAll: () => [],
  }
  new Function('document', 'window', 'navigator', PAY_SCRIPT)(document, win, {})
  const fire = (name: string) => on[name]?.()
  return { field, button, fire }
}

const typing = (value: string) => {
  const p = page()
  p.field.value = value
  p.fire('field:input')
  return p.button.textContent
}

describe('the Pay button follows the amount field', () => {
  it.each([
    ['100', 'Pay ₦100.00'],
    ['1,250,000.5', 'Pay ₦1,250,000.50'],
    ['₦2479167.00', 'Pay ₦2,479,167.00'],
    ['N 2,479,167', 'Pay ₦2,479,167.00'],
    ['ngn100.', 'Pay ₦100.00'],
    ['000123', 'Pay ₦123.00'],
    ['999999999999.99', 'Pay ₦999,999,999,999.99'],
    ['', 'Pay'],
    ['abc', 'Pay'],
    ['-100', 'Pay'],
    ['100abc', 'Pay'],
    ['100.001', 'Pay'],
    ['1.2.3', 'Pay'],
  ])('typing %j shows %j', (typed, label) => {
    expect(typing(typed)).toBe(label)
  })

  it('reads exactly as the server does', () => {
    for (const typed of ['1,000', ' ₦5 ', 'NGN 7.5', 'N1.', '0.01', '12a', '₦-1', 'USD 5', '1e3']) {
      const server = readPayAmount(typed)
      expect(typing(typed), typed).toBe(server ? `Pay ₦${groupedAmount(server)}` : 'Pay')
    }
  })

  it('labels the button on load: an error page shows what was typed', () => {
    const p = page('5,000')
    expect(p.button.textContent).toBe('Pay ₦5,000.00')
    expect(page('12abc').button.textContent).toBe('Pay')
  })

  it('regroups the field on blur, and leaves what does not read alone', () => {
    const p = page()
    p.field.value = '2479167.5'
    p.fire('field:blur')
    expect(p.field.value).toBe('2,479,167.50')
    p.field.value = '12abc'
    p.fire('field:blur')
    expect(p.field.value).toBe('12abc')
  })

  it('says Opening Paystack once tapped, and comes back on Back (pageshow)', () => {
    const p = page('100')
    p.fire('form:submit')
    expect(p.button).toMatchObject({ disabled: true, textContent: 'Opening Paystack…' })
    p.fire('window:pageshow')
    expect(p.button).toMatchObject({ disabled: false, textContent: 'Pay ₦100.00' })
  })
})

describe('the error state', () => {
  it('names the error first, marks and focuses the field, and says so in the title', () => {
    const html = renderPayPage({
      ...view,
      form: { ...form, value: '50', buttonAmount: '50.00', error: 'Enter at least ₦100.00.' },
    })
    expect(html).toContain('aria-describedby="amount-error amount-hint"')
    expect(html).toContain('aria-invalid="true" autofocus')
    expect(html).toContain('<title>Error: Pay Victoria Gardens Dev. Ltd</title>')
    const fine = renderPayPage(view)
    expect(fine).not.toContain('autofocus')
    expect(fine).toContain('<title>Pay Victoria Gardens Dev. Ltd</title>')
  })

  it('a typed amount that does not read draws plain Pay', () => {
    expect(renderPayPage({ ...view, form: { ...form, buttonAmount: null } })).toContain(
      'id="pay">Pay</button>',
    )
  })

  it('without a card form (under Paystack’s floor) shows the note and the transfer rows only', () => {
    const html = renderPayPage({
      ...view,
      form: null,
      cardNote: 'Pay it by bank transfer.',
      banks: [{ bankName: 'Wema Bank', accountNumber: '0123456789', accountName: 'Collections' }],
    })
    expect(html).not.toContain('<form')
    expect(html).toContain('<p>Pay it by bank transfer.</p>')
    expect(html).toContain('<dt>Account number</dt>')
  })
})

describe('transfer details', () => {
  it('are labelled rows, each with Copy and selectable as a whole', () => {
    const html = renderPayPage({
      ...view,
      banks: [{ bankName: 'Wema Bank', accountNumber: '0123456789', accountName: 'Collections' }],
    })
    for (const [label, value] of [
      ['Bank', 'Wema Bank'],
      ['Account number', '0123456789'],
      ['Account name', 'Collections'],
      ['Narration', 'SUB-0142'],
    ]) {
      expect(html).toMatch(
        new RegExp(
          `<dt>${label}</dt><dd><span class="v" id="[^"]+">${value}</span><button type="button" class="copy"`,
        ),
      )
    }
    expect(html).toContain('user-select:all')
  })
})

describe('the frame', () => {
  it('carries the legal footer and the contact bar; a light band gets its edge', () => {
    const html = renderPayPage({
      ...view,
      palette: { band: '#FFFFFF', bandNeedsEdge: true } as unknown as PayPageView['palette'],
      contact: [
        { label: 'WhatsApp', value: '+234 803 000 0001', href: 'https://wa.me/2348030000001' },
      ],
    })
    expect(html).toContain('<p class="ft">Victoria Gardens Dev. Ltd · RC 1234567</p>')
    expect(html).toContain('href="https://wa.me/2348030000001"')
    expect(html).toContain('<body class="edge">')
  })

  it('the received page shows the amount large with a tick, no status role', () => {
    const html = renderResultPage({
      ...view,
      title: 'Payment received',
      message: 'Receipt RCT-0210 is on its way to a•••@gmail.com. You can close this page.',
      amount: '₦50,000.00',
      links: [],
    })
    expect(html).toMatch(/<p class="amount"><svg[^>]*>.*<\/svg><span>₦50,000\.00<\/span><\/p>/)
    expect(html).not.toContain('role="status"')
  })
})

describe('escaping', () => {
  it('draws a typed value and a company name as text, never as markup', () => {
    const evil = '"><script>x()</script>'
    const html = renderPayPage({
      ...view,
      company: evil,
      form: { ...form, value: evil, error: evil },
    })
    expect(html).not.toContain('<script>x()')
    expect(html).toContain('&lt;script&gt;x()')
    const result = renderResultPage({
      ...view,
      title: evil,
      message: evil,
      amount: null,
      links: [],
    })
    expect(result).not.toContain('<script>x()')
    expect(result).not.toContain('Try again')
  })
})

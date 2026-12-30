import { describe, expect, it } from 'vitest'
import { checkPayAmount, maskedEmail, PAY_PAGE_WORDS, type PayRow, payOffer } from './pay-page'

// Finance slice 12 PR 2 (plan §2 rule 13, owner Q4): the pay page's amount, exact to the kobo.

const row = (dueOn: string, amount: string, paid = '0.00', voided = false): PayRow => ({
  dueOn,
  amount,
  paid,
  voided,
})
const TODAY = '2026-12-30'

describe('payOffer', () => {
  it('starts at what is due now: overdue rows and today’s, less what was paid', () => {
    const rows = [
      row('2026-11-30', '2479167.00', '1000000.00'),
      row('2026-12-30', '2479167.00'),
      row('2027-01-30', '2479167.00'),
    ]
    expect(payOffer(rows, '12400000.00', TODAY)).toEqual({
      kind: 'payable',
      prefill: '3958334.00',
      lead: { kind: 'due_now' },
      max: '12400000.00',
    })
  })

  it('starts at the next row when nothing is due now, the day after a row was paid', () => {
    const rows = [row('2026-12-29', '500.00', '500.00'), row('2027-01-05', '2479167.00')]
    expect(payOffer(rows, '2479167.00', TODAY)).toMatchObject({
      prefill: '2479167.00',
      lead: { kind: 'next_due', dueOn: '2027-01-05' },
    })
  })

  it('skips voided rows', () => {
    const rows = [row('2026-12-01', '900.00', '0.00', true), row('2027-02-01', '1000.00')]
    expect(payOffer(rows, '1000.00', TODAY)).toMatchObject({ prefill: '1000.00' })
  })

  it('never starts below ₦100.00 nor above what is left', () => {
    expect(payOffer([row('2026-12-01', '50.00')], '50000.00', TODAY)).toMatchObject({
      prefill: '100.00',
    })
    expect(payOffer([row('2026-12-01', '9000.00')], '150.50', TODAY)).toMatchObject({
      prefill: '150.50',
      max: '150.50',
    })
  })

  it('offers nothing when less than ₦100.00 is left', () => {
    expect(payOffer([row('2026-12-01', '99.99')], '99.99', TODAY)).toEqual({ kind: 'nothing_due' })
    expect(payOffer([], '0.00', TODAY)).toEqual({ kind: 'nothing_due' })
  })
})

describe('checkPayAmount', () => {
  it('reads commas, the naira sign and up to two decimals exactly', () => {
    expect(checkPayAmount('₦2,479,167.5', '12400000.00')).toEqual({
      ok: true,
      amount: '2479167.50',
    })
    expect(checkPayAmount(' 100 ', '100.00')).toEqual({ ok: true, amount: '100.00' })
    expect(checkPayAmount('0.1', '100.00')).toMatchObject({ ok: false })
  })

  it('refuses below ₦100.00, above the balance, and anything that is not an amount', () => {
    expect(checkPayAmount('99.99', '500.00')).toEqual({
      ok: false,
      message: 'Enter at least ₦100.00.',
    })
    expect(checkPayAmount('12400000.01', '12400000.00')).toEqual({
      ok: false,
      message: "That's more than the ₦12,400,000.00 left on this sale.",
    })
    for (const bad of ['', 'abc', '1e5', '-200', '100.001', '1,00,0.5.5']) {
      expect(checkPayAmount(bad, '500.00')).toMatchObject({ ok: false })
    }
  })
})

describe('pay page words', () => {
  it('masks the email and says what was received', () => {
    expect(maskedEmail('adaeze@gmail.com')).toBe('a•••@gmail.com')
    expect(maskedEmail('nope')).toBe('•••')
    expect(PAY_PAGE_WORDS.received('2479167.00', 'RCT-0210', 'a•••@gmail.com')).toBe(
      '₦2,479,167.00 · Your receipt RCT-0210 is on its way to a•••@gmail.com.',
    )
    expect(PAY_PAGE_WORDS.pay('2479167.00')).toBe('Pay ₦2,479,167.00')
    expect(PAY_PAGE_WORDS.nextDue('2027-01-05', '2479167.00')).toBe(
      'Next due 5 Jan 2027 · ₦2,479,167.00',
    )
  })
})

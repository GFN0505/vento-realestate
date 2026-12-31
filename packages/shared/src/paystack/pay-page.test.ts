import { describe, expect, it } from 'vitest'
import {
  checkPayAmount,
  groupedAmount,
  maskedEmail,
  PAY_PAGE_WORDS,
  type PayRow,
  payOffer,
  readPayAmount,
} from './pay-page'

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
      min: '100.00',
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

  it('with less than ₦100.00 left, takes exactly what is left; nothing only at zero', () => {
    expect(payOffer([row('2026-12-01', '99.99')], '99.99', TODAY)).toEqual({
      kind: 'payable',
      prefill: '99.99',
      lead: { kind: 'due_now' },
      min: '99.99',
      max: '99.99',
    })
    expect(payOffer([row('2026-12-01', '50.00')], '50.00', TODAY)).toMatchObject({
      min: '50.00',
      max: '50.00',
    })
    // Under Paystack's ₦50.00 floor a card can't take it: still owed, by transfer.
    expect(payOffer([row('2026-12-01', '49.99')], '49.99', TODAY)).toEqual({
      kind: 'transfer_only',
      balance: '49.99',
    })
    expect(payOffer([row('2026-12-01', '0.01')], '0.01', TODAY)).toEqual({
      kind: 'transfer_only',
      balance: '0.01',
    })
    expect(payOffer([], '0.00', TODAY)).toEqual({ kind: 'nothing_due' })
    expect(PAY_PAGE_WORDS.transferOnly('0.01')).toBe(
      "₦0.01 is left on this sale. That's less than a card payment can take (₦50.00), so please pay it by bank transfer.",
    )
    expect(checkPayAmount('99.99', '99.99', '99.99')).toEqual({ ok: true, amount: '99.99' })
    expect(checkPayAmount('50', '99.99', '99.99')).toEqual({
      ok: false,
      message: 'Enter at least ₦99.99.',
    })
  })
})

describe('checkPayAmount', () => {
  it('one rule: spaces, commas, a leading ₦, N or NGN and a trailing dot; nothing else', () => {
    expect(readPayAmount(' ₦ 2,479,167.5 ')).toBe('2479167.50')
    expect(readPayAmount('N100')).toBe('100.00')
    expect(readPayAmount('ngn 100.')).toBe('100.00')
    expect(readPayAmount('NGN1 000')).toBe('1000.00')
    for (const bad of [
      '',
      '-100',
      '100abc',
      'abc',
      'USD100',
      '1e5',
      '100.001',
      '1.2.3',
      '₦₦100',
      '.',
    ]) {
      expect(readPayAmount(bad), bad).toBeNull()
    }
    expect(groupedAmount('2479167.5')).toBe('2,479,167.50')
    expect(groupedAmount('100')).toBe('100.00')
  })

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
    expect(PAY_PAGE_WORDS.received(['RCT-0210'], 'a•••@gmail.com')).toBe(
      'Receipt RCT-0210 is on its way to a•••@gmail.com. You can close this page.',
    )
    expect(PAY_PAGE_WORDS.received(['RCT-0210', 'RCT-0211'], 'a•••@gmail.com')).toBe(
      'Receipts RCT-0210, RCT-0211 are on their way to a•••@gmail.com. You can close this page.',
    )
    expect(PAY_PAGE_WORDS.pay('2479167.00')).toBe('Pay ₦2,479,167.00')
    expect(PAY_PAGE_WORDS.nextDue('2027-01-05')).toBe('Next due 5 Jan 2027')
    expect(PAY_PAGE_WORDS.amountHint('100.00', '85000000.00')).toBe(
      'Between ₦100.00 and ₦85,000,000.00, your balance on this unit.',
    )
    expect(PAY_PAGE_WORDS.amountHint('50.00', '50.00')).toBe('Your balance on this unit is ₦50.00.')
  })
})

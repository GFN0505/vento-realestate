import { describe, expect, it } from 'vitest'
import { check } from './close.fixture'
import { rowAmountText } from './lock-words'

// A checklist row's figure: a control account's rows are differences, the rest amounts.

describe('rowAmountText', () => {
  it('says how much a vendor differs on trade payables, whichever way it leans', () => {
    const tp = check({ key: 'trade_payables', title: 'Trade payables', state: 'open' })
    expect(rowAmountText(tp, '80000.00')).toBe('differs by ₦80,000.00')
    expect(rowAmountText(tp, '-80000.00')).toBe('differs by ₦80,000.00')
  })

  it('says how much a bank account differs from its statement, in its own currency', () => {
    const bank = check({ key: 'bank_statements', title: 'Bank statements', state: 'open' })
    expect(rowAmountText(bank, '-45000.00')).toBe('differs by ₦45,000.00')
    expect(rowAmountText(bank, '-120.50', 'GBP')).toBe('differs by £120.50')
  })

  it('keeps goods received over 60 days ago as the amount still unbilled', () => {
    const old = check({ key: 'goods_unbilled', title: 'Goods received over 60 days ago' })
    expect(rowAmountText(old, '19600000.00')).toBe('₦19,600,000.00')
  })

  it('shows foreign money in Unmatched money in in its own currency, never as naira', () => {
    const unmatched = check({ key: 'unmatched_open', title: 'Unmatched money in' })
    expect(rowAmountText(unmatched, '100.00', 'USD')).toBe('$100.00')
    expect(rowAmountText(unmatched, '2479167.00')).toBe('₦2,479,167.00')
  })
})

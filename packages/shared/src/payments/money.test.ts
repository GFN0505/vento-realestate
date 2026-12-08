import { describe, expect, it } from 'vitest'
import { amountNgn, planPriceChangeAmount, sumAmounts } from './money'
import {
  dueDateText,
  moneyText,
  planPercentText,
  priceChangeWords,
  templateProjectsText,
} from './words'

describe('planPriceChangeAmount', () => {
  it('rounds the plan change half up to the whole naira, signed', () => {
    expect(planPriceChangeAmount('79560000.00', '12.00')).toBe('9547200.00')
    expect(planPriceChangeAmount('72000000.00', '-5.00')).toBe('-3600000.00')
    expect(planPriceChangeAmount('85000000.00', '0.00')).toBe('0.00')
  })

  it('takes a tie away from zero, as Postgres round() does', () => {
    // ₦1,001 × 50% = ₦500.50 → ₦501 (either sign); ₦999 × 0.05% = ₦0.4995 → ₦0.
    expect(planPriceChangeAmount('1001.00', '50.00')).toBe('501.00')
    expect(planPriceChangeAmount('1001.00', '-50.00')).toBe('-501.00')
    expect(planPriceChangeAmount('999.00', '0.05')).toBe('0.00')
  })
})

describe('amountNgn', () => {
  it('converts at the recorded rate, half up to the kobo', () => {
    expect(amountNgn('2450.00', '1960.000000')).toBe('4802000.00')
    expect(amountNgn('0.01', '1960.125000')).toBe('19.60')
    expect(amountNgn('0.01', '1960.500000')).toBe('19.61')
  })
})

describe('sumAmounts', () => {
  it('adds without floating point error', () => {
    expect(sumAmounts(['0.10', '0.20'])).toBe('0.30')
    expect(sumAmounts([])).toBe('0.00')
  })
})

describe('schedule words', () => {
  it('shows money with its currency and kobo', () => {
    expect(moneyText('25500000', 'NGN')).toBe('₦25,500,000.00')
    expect(moneyText('2450', 'GBP')).toBe('£2,450.00')
    expect(moneyText('-3600000', 'NGN')).toBe('−₦3,600,000.00')
  })

  it('shows dates, percentages and price changes as the spec writes them', () => {
    expect(dueDateText('2026-12-14')).toBe('14 Dec 2026')
    expect(planPercentText('30.00')).toBe('30%')
    expect(planPercentText('12.50')).toBe('12.5%')
    expect(priceChangeWords('-5.00')).toBe('5% off')
    expect(priceChangeWords('12.00')).toBe('+12%')
    expect(priceChangeWords('0.00')).toBeNull()
  })
})

describe('templateProjectsText', () => {
  it('names the projects the viewer may see and counts the rest', () => {
    const vg = { name: 'Victoria Gardens Phase 2' }
    expect(templateProjectsText({ allProjects: true, projects: [], hiddenProjects: 0 })).toBe(
      'All projects',
    )
    expect(templateProjectsText({ allProjects: false, projects: [vg], hiddenProjects: 2 })).toBe(
      'Victoria Gardens Phase 2 +2 other projects',
    )
    expect(templateProjectsText({ allProjects: false, projects: [], hiddenProjects: 1 })).toBe(
      '1 other project',
    )
  })
})

import { describe, expect, it } from 'vitest'
import { rateRow, usedRow, withdrawnRow } from './fx.fixture'
import { rateName, rateText, statusDetail, withdrawLead, withdrawTitle } from './fx-words'

describe('FX rates words', () => {
  it('shows a rate with two decimals at least and up to six, never through a float', () => {
    expect(rateText('1975.000000')).toBe('₦1,975.00')
    expect(rateText('1397.250000')).toBe('₦1,397.25')
    expect(rateText('1397.253400')).toBe('₦1,397.2534')
    expect(rateText('1234567.123456')).toBe('₦1,234,567.123456')
  })

  it('says who used a rate, and who withdrew it and why', () => {
    expect(statusDetail(rateRow())).toBeNull()
    expect(statusDetail(usedRow({ usedCount: 1 }))).toBe('by RCT-0031')
    expect(statusDetail(usedRow())).toBe('by RCT-0031 and 2 others')
    expect(statusDetail(withdrawnRow())).toBe('2 Jan by Tunde Ola: “Typed 1,975 for 1,957”')
  })

  it('asks to withdraw with what it changes', () => {
    const r = usedRow()
    expect(rateName(r)).toBe('CBN GBP rate for 24 Dec 2026')
    expect(withdrawTitle(r)).toBe('Withdraw the CBN GBP rate for 24 Dec 2026?')
    expect(withdrawLead(r)).toBe(
      'RCT-0031 and 2 others used it. They keep ₦1,975.00. Receipts and revaluation stop offering it, and you can add the right rate after.',
    )
    expect(withdrawLead(usedRow({ usedCount: 1 }))).toMatch(
      /^RCT-0031 used it\. It keeps ₦1,975\.00\./,
    )
  })
})

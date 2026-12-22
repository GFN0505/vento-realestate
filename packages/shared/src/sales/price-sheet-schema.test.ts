import { describe, expect, it } from 'vitest'
import { isOutright, planNamesLine, sheetNaira, sheetPriceRange } from './price-sheet-schema'

describe('price sheet words', () => {
  it('writes whole naira without kobo, and kobo when there are any', () => {
    expect(sheetNaira('85000000.00')).toBe('₦85,000,000')
    expect(sheetNaira('1250.50')).toBe('₦1,250.50')
  })

  it('writes a range only when the prices differ', () => {
    expect(sheetPriceRange('85000000.00', '90000000.00')).toBe('₦85,000,000 – ₦90,000,000')
    expect(sheetPriceRange('85000000.00', '85000000')).toBe('₦85,000,000')
  })

  it('knows an outright plan', () => {
    expect(isOutright({ depositPercent: '100.00', months: 0 })).toBe(true)
    expect(isOutright({ depositPercent: '30.00', months: 24 })).toBe(false)
  })

  it('names plans Outright first, then by months, at most three', () => {
    const plan = (name: string, months: number, depositPercent = '30.00') => ({
      name,
      months,
      depositPercent,
    })
    expect(
      planNamesLine([plan('24 months', 24), plan('Outright', 0, '100.00'), plan('12 months', 12)]),
    ).toEqual(['Outright', '12 months', '24 months'])
    expect(
      planNamesLine([
        plan('6 months', 6),
        plan('12 months', 12),
        plan('18 months', 18),
        plan('24 months', 24),
      ]),
    ).toEqual(['6 months', '12 months', '+2 more'])
    expect(planNamesLine([])).toEqual([])
  })
})

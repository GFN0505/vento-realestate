import { describe, expect, it } from 'vitest'
import { effectWords, sourceLine, trendWords, vsBoq } from './rates-words'

const effect = (difference: string | null) => ({
  projectId: '0193a000-0000-7000-8000-000000000001',
  projectName: 'Victoria Gardens Phase 2',
  quantity: '18400.000',
  boqAmount: '158240000.00',
  atTodayRates: difference === null ? null : '180320000.00',
  difference,
})

describe('material rates words', () => {
  it('names where the latest price came from, and when', () => {
    expect(
      sourceLine({
        rate: '9800.00',
        rateOn: '2026-11-25',
        source: 'quote',
        supplierName: 'BUA Distributors',
      }),
    ).toBe('BUA Distributors · 25 Nov 2026')
    expect(
      sourceLine({ rate: '9800.00', rateOn: '2026-11-18', source: 'manual', supplierName: null }),
    ).toBe('Entered · 18 Nov 2026')
    expect(sourceLine(null)).toBe('No price yet')
  })

  it('puts an arrow and words on vs BoQ, rose when dearer and emerald when cheaper', () => {
    expect(vsBoq('14.0')).toEqual({ text: '↑ 14.0%', tone: 'rose', words: ' above the BoQ rate' })
    expect(vsBoq('-5.3')).toEqual({
      text: '↓ 5.3%',
      tone: 'emerald',
      words: ' below the BoQ rate',
    })
    expect(vsBoq(null)).toEqual({ text: '—', tone: null, words: 'No BoQ items linked' })
  })

  it('says the 6-month trend in words for screen readers', () => {
    expect(trendWords([])).toBe('No prices in the last 6 months')
    expect(trendWords([{ on: '2026-11-25', rate: '9800.00' }])).toBe(
      'One price in 6 months: ₦9,800',
    )
    expect(
      trendWords([
        { on: '2026-06-10', rate: '8300.00' },
        { on: '2026-11-25', rate: '9800.00' },
      ]),
    ).toBe('Rising from ₦8,300 to ₦9,800 over 6 months')
    expect(
      trendWords([
        { on: '2026-06-10', rate: '9800.00' },
        { on: '2026-11-25', rate: '9800.00' },
      ]),
    ).toBe('Steady at ₦9,800 over 6 months')
  })

  it("words a material's effect on each project", () => {
    expect(effectWords(effect('22080000.00'))).toBe("₦22,080,000 over BoQ at today's rate")
    expect(effectWords(effect('-1200000.00'))).toBe("₦1,200,000 under BoQ at today's rate")
    expect(effectWords(effect('0.00'))).toBe('At the BoQ rate')
    expect(effectWords(effect(null))).toBe('No price yet')
  })
})

import { describe, expect, it } from 'vitest'
import {
  atTodayLine,
  boqTotalLine,
  itemCount,
  keepTitle,
  overWords,
  revisedFrom,
  revisedFromCompact,
  spentLine,
  unweightedNote,
} from './costs-words'

describe('costs words', () => {
  it('says "Revised from" only when the budget moved since it was kept', () => {
    expect(revisedFrom('3100000000.00', '3050000000.00')).toBe('Revised from ₦3,050,000,000')
    expect(revisedFromCompact('3100000000.00', '3050000000.00')).toBe('Revised from ₦3.05bn')
    expect(revisedFrom('3100000000.00', '3100000000.00')).toBeNull()
    expect(revisedFrom('3100000000.00', null)).toBeNull()
  })

  it('words an overrun with its amount and share, and nothing when within budget', () => {
    expect(overWords({ amount: '28000000.00', percent: '5.1' })).toBe('₦28,000,000 over · +5.1%')
    expect(overWords({ amount: '5.00', percent: null })).toBe('₦5 over')
    expect(overWords(null)).toBeNull()
  })

  it('reads the spend and the totals as the spec writes them', () => {
    expect(spentLine({ spent: '0.00', budget: '3100000000.00', committed: '0.00' })).toBe(
      '₦0 of ₦3,100,000,000 · ₦0 committed',
    )
    expect(boqTotalLine('3100000000.00', 612)).toBe('₦3,100,000,000 · 612 items')
    expect(itemCount(1)).toBe('1 item')
    expect(keepTitle('3100000000.00')).toBe('Keep ₦3,100,000,000 as the original budget?')
  })

  it("shows today's rates only when they differ from the BoQ", () => {
    expect(atTodayLine('38400000.00')).toBe("At today's rates: +₦38,400,000")
    expect(atTodayLine('-1200.00')).toBe("At today's rates: −₦1,200")
    expect(atTodayLine('0.00')).toBeNull()
  })

  it('names the phases that weigh nothing for progress', () => {
    expect(unweightedNote(['handover'])).toBe(
      "Handover has no BoQ items, so it doesn't count towards progress.",
    )
    expect(unweightedNote(['roofing', 'external_works', 'handover'])).toBe(
      "Roofing, External works and Handover have no BoQ items, so they don't count towards progress.",
    )
    expect(unweightedNote([])).toBeNull()
  })
})

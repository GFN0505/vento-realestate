import { describe, expect, it } from 'vitest'
import { cellText, numberText } from './cell-text'

describe("a cell's text", () => {
  it('shows a double as Excel does, never its binary noise', () => {
    expect(numberText(0.1 + 0.2)).toBe('0.3')
    expect(numberText(9800)).toBe('9800')
    expect(numberText(180320000.00000003)).toBe('180320000')
    expect(numberText(1999.995)).toBe('1999.995')
    expect(numberText(18400 * 8600)).toBe('158240000')
  })

  it('writes very large and very small numbers in plain digits', () => {
    expect(numberText(1.5e-7)).toBe('0.00000015')
    expect(numberText(1.2e21)).toBe('1200000000000000000000')
    expect(numberText(-2.5e-7)).toBe('-0.00000025')
  })

  it('reads text, dates, booleans and blanks', () => {
    expect(cellText('  Cement  42.5R ')).toBe('Cement 42.5R')
    expect(cellText(new Date(Date.UTC(2026, 10, 25)))).toBe('2026-11-25')
    expect(cellText(true)).toBe('TRUE')
    expect(cellText(null)).toBe('')
    expect(cellText(Number.NaN)).toBe('')
  })
})

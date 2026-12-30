import { describe, expect, it } from 'vitest'
import { fromKobo, koboFits, toKobo } from './money'

describe('toKobo', () => {
  it('converts naira to whole kobo exactly', () => {
    expect(toKobo('2500000.00')).toBe('250000000')
    expect(toKobo('2479167.00')).toBe('247916700')
    expect(toKobo('0.01')).toBe('1')
    expect(toKobo('0.10')).toBe('10')
    expect(toKobo('999999999999.99')).toBe('99999999999999')
  })

  it('never drifts the way float maths does', () => {
    // 0.29 × 100 is 28.999999999999996 in floating point.
    expect(toKobo('0.29')).toBe('29')
    expect(toKobo('1.15')).toBe('115')
  })

  it('refuses a fraction of a kobo or a negative amount', () => {
    expect(() => toKobo('1.005')).toThrow(RangeError)
    expect(() => toKobo('-1.00')).toThrow(RangeError)
  })
})

describe('fromKobo', () => {
  it('converts Paystack amounts back to naira strings', () => {
    expect(fromKobo(247916700)).toBe('2479167.00')
    expect(fromKobo('1')).toBe('0.01')
    expect(fromKobo(0)).toBe('0.00')
  })

  it('round-trips with toKobo', () => {
    for (const naira of ['0.01', '100.00', '2479167.00', '12345678.99']) {
      expect(fromKobo(toKobo(naira))).toBe(naira)
    }
  })

  it('refuses fractions, negatives and words', () => {
    expect(() => fromKobo(1.5)).toThrow(RangeError)
    expect(() => fromKobo(-100)).toThrow(RangeError)
    expect(() => fromKobo('12.5')).toThrow(RangeError)
    expect(() => fromKobo('abc')).toThrow(RangeError)
    expect(() => fromKobo(Number.MAX_SAFE_INTEGER + 2)).toThrow(RangeError)
  })

  it('holds at most 14 digits of kobo, what numeric(14,2) stores', () => {
    expect(fromKobo('99999999999999')).toBe('999999999999.99')
    expect(() => fromKobo('100000000000000')).toThrow(RangeError)
    expect(() => fromKobo(100000000000000)).toThrow(RangeError)
    expect(koboFits('99999999999999')).toBe(true)
    expect(koboFits('100000000000000')).toBe(false)
    expect(koboFits(-1)).toBe(false)
  })
})

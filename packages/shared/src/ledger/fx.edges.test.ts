import { describe, expect, it } from 'vitest'
import {
  offeredRate,
  rateChangePercent,
  rateDifferencePercent,
  rateJump,
  rateOptions,
  rateWindow,
  revalueUnit,
} from './fx'

// The rate rules at month, year and leap-day edges, and rounding at large values (Finance slice 7
// plan §2, §9).

const cbn = (date: string) => ({ currency: 'GBP', date, source: 'cbn_official' as const })

describe('the window across calendar edges', () => {
  it.each([
    ['2027-01-03', '2026-12-27'],
    ['2028-03-07', '2028-02-29'],
    ['2027-03-07', '2027-02-28'],
    ['2027-02-07', '2027-01-31'],
  ])('for %s starts on %s', (on, from) => {
    expect(rateWindow(on)).toEqual({ from, to: on })
  })

  it('offers a leap day’s rate seven days later, not eight', () => {
    const rates = [cbn('2028-02-29')]
    expect(offeredRate(rates, 'GBP', '2028-03-07')).toEqual(rates[0])
    expect(offeredRate(rates, 'GBP', '2028-03-08')).toBeNull()
  })
})

describe('ordering', () => {
  it('lists the window latest day first, CBN then bank then manual, without withdrawn ones', () => {
    const rates = [
      { ...cbn('2027-01-01'), source: 'manual' as const },
      cbn('2027-01-01'),
      { ...cbn('2027-01-04'), withdrawn: true },
      { ...cbn('2027-01-02'), source: 'manual' as const },
      { ...cbn('2027-01-01'), source: 'bank' as const },
    ]
    expect(rateOptions(rates, 'GBP', '2027-01-04').map((r) => `${r.date} ${r.source}`)).toEqual([
      '2027-01-02 manual',
      '2027-01-01 cbn_official',
      '2027-01-01 bank',
      '2027-01-01 manual',
    ])
  })
})

describe('the 10% guard', () => {
  it.each([
    ['1100.000000', '1000.000000', null],
    ['900.000000', '1000.000000', null],
    ['1100.000001', '1000.000000', { percent: '10', above: true }],
    ['899.999999', '1000.000000', { percent: '10', above: false }],
  ])('%s after %s', (rate, previous, expected) => {
    expect(rateJump(rate, previous)).toEqual(expected)
  })
})

describe('percentages and naira', () => {
  it('rounds a half up in the difference from CBN, either side', () => {
    expect(rateDifferencePercent('1000.5', '1000')).toBe('0.1')
    expect(rateDifferencePercent('999.5', '1000')).toBe('0.1')
    expect(rateDifferencePercent('1000.49', '1000')).toBe('0.0')
  })

  it('never shows a signed zero change', () => {
    expect(rateChangePercent('999.99', '1000')).toBe('0.0')
  })

  it('keeps every kobo on a large balance at a six-decimal rate', () => {
    expect(revalueUnit('99999999.99', '0.00', '1975.123456')).toEqual({
      newNgn: '197512345580.25',
      difference: '197512345580.25',
    })
  })

  it('rounds a liability’s half kobo away from zero', () => {
    expect(revalueUnit('-0.01', '0.00', '0.5').newNgn).toBe('-0.01')
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  addFxRateInput,
  offeredRate,
  RATE_LOOKBACK_DAYS,
  rateChangePercent,
  rateDifferencePercent,
  rateJump,
  rateLabel,
  rateOptions,
  revaluationDigest,
  revalueUnit,
  withdrawFxRateInput,
} from './fx'

// The FX product rules (Finance slice 7 plan §4, §9 "Shared"; decision 0077): the offered rate and
// its 7-day window, revaluing a unit half up once, the CBN comparison, the typo guard and labels.

type R = {
  id: string
  currency: string
  date: string
  source: 'cbn_official' | 'bank' | 'manual'
  withdrawn?: boolean
}
const r = (id: string, date: string, source: R['source'] = 'cbn_official', more = {}): R => ({
  id,
  currency: 'GBP',
  date,
  source,
  ...more,
})

describe('offeredRate', () => {
  it('offers the rate dated the day itself', () => {
    expect(offeredRate([r('a', '2027-01-07'), r('b', '2027-01-08')], 'GBP', '2027-01-08')?.id).toBe(
      'b',
    )
  })

  it("falls back from a Saturday to Friday's rate, labelled with its weekday", () => {
    const friday = r('fri', '2027-01-08')
    const offered = offeredRate([friday], 'GBP', '2027-01-09')
    expect(offered?.id).toBe('fri')
    expect(rateLabel(friday, '2027-01-09')).toBe('CBN · Fri 8 Jan 2027')
    expect(rateLabel(friday, '2027-01-08')).toBe('CBN · 8 Jan 2027')
  })

  it('offers a rate 7 days back and none 8 days back', () => {
    expect(RATE_LOOKBACK_DAYS).toBe(7)
    expect(offeredRate([r('a', '2027-01-01')], 'GBP', '2027-01-08')?.id).toBe('a')
    expect(offeredRate([r('a', '2026-12-31')], 'GBP', '2027-01-08')).toBeNull()
  })

  it('never offers a rate dated after the day', () => {
    expect(offeredRate([r('a', '2027-01-09')], 'GBP', '2027-01-08')).toBeNull()
  })

  it('prefers CBN over bank and manual on the same day', () => {
    const rates = [
      r('m', '2027-01-08', 'manual'),
      r('b', '2027-01-08', 'bank'),
      r('c', '2027-01-08'),
    ]
    expect(offeredRate(rates, 'GBP', '2027-01-08')?.id).toBe('c')
    expect(offeredRate(rates.slice(0, 2), 'GBP', '2027-01-08')?.id).toBe('b')
  })

  it('takes a newer bank rate over an older CBN rate (latest date first, then source)', () => {
    const rates = [r('c', '2027-01-07'), r('b', '2027-01-08', 'bank')]
    expect(offeredRate(rates, 'GBP', '2027-01-08')?.id).toBe('b')
    // Record receipt's pre-fill asks for CBN only.
    expect(offeredRate(rates, 'GBP', '2027-01-08', ['cbn_official'])?.id).toBe('c')
  })

  it('ignores withdrawn rates and other currencies', () => {
    const rates = [
      r('w', '2027-01-08', 'cbn_official', { withdrawn: true }),
      r('u', '2027-01-08', 'cbn_official', { currency: 'USD' }),
      r('old', '2027-01-06'),
    ]
    expect(offeredRate(rates, 'GBP', '2027-01-08')?.id).toBe('old')
  })

  it("lists the window's live rates in the order they'd be offered", () => {
    const rates = [
      r('b7', '2027-01-07', 'bank'),
      r('c8', '2027-01-08'),
      r('c7', '2027-01-07'),
      r('w8', '2027-01-08', 'bank', { withdrawn: true }),
      r('c0', '2026-12-31'),
    ]
    expect(rateOptions(rates, 'GBP', '2027-01-08').map((x) => x.id)).toEqual(['c8', 'c7', 'b7'])
  })
})

describe('revalueUnit', () => {
  it('revalues £12,600 carried at ₦24,696,000 to ₦1,975 (+₦189,000.00)', () => {
    expect(revalueUnit('12600.00', '24696000.00', '1975.000000')).toEqual({
      newNgn: '24885000.00',
      difference: '189000.00',
    })
  })

  it('rounds exactly half a kobo away from zero, both signs', () => {
    expect(revalueUnit('0.01', '0.00', '0.500000')).toEqual({ newNgn: '0.01', difference: '0.01' })
    expect(revalueUnit('-0.01', '0.00', '0.500000')).toEqual({
      newNgn: '-0.01',
      difference: '-0.01',
    })
  })

  it('clears a settled balance: currency 0 with ₦0.01 left revalues to 0, difference −0.01', () => {
    expect(revalueUnit('0.00', '0.01', '1975.000000')).toEqual({
      newNgn: '0.00',
      difference: '-0.01',
    })
  })

  it('handles a liability (credit, negative) moving the other way', () => {
    // £1,000 owed at ₦1,960, closing ₦1,975: the liability grows by ₦15,000 (a loss).
    expect(revalueUnit('-1000.00', '-1960000.00', '1975')).toEqual({
      newNgn: '-1975000.00',
      difference: '-15000.00',
    })
  })

  it("works near numeric(14,2)'s limit and refuses past it", () => {
    expect(revalueUnit('500000000.00', '0.00', '1999.999999')).toEqual({
      newNgn: '999999999500.00',
      difference: '999999999500.00',
    })
    expect(() => revalueUnit('600000000.00', '0.00', '1999.999999')).toThrow(RangeError)
  })
})

describe('rateDifferencePercent', () => {
  it('says how far a rate is from CBN, one decimal, half up', () => {
    expect(rateDifferencePercent('2016.50', '1975')).toBe('2.1')
    expect(rateDifferencePercent('1975.99', '1975')).toBe('0.1')
    expect(rateDifferencePercent('1975', '1975')).toBe('0.0')
    expect(rateDifferencePercent('1933.50', '1975')).toBe('2.1')
    // 41 ÷ 2,000 = 2.05% exactly: rounds up.
    expect(rateDifferencePercent('2041', '2000')).toBe('2.1')
  })
})

describe('rateJump', () => {
  it('asks nothing at exactly 10% and confirms just over it', () => {
    expect(rateJump('2200', '2000')).toBeNull()
    expect(rateJump('1800', '2000')).toBeNull()
    expect(rateJump('2200.2', '2000')).toEqual({ percent: '10.01', above: true })
  })

  it('names a typo ten times the last rate', () => {
    expect(rateJump('19750', '1975')).toEqual({ percent: '900', above: true })
    expect(rateJump('197.5', '1975')).toEqual({ percent: '90', above: false })
  })
})

describe('rateChangePercent', () => {
  it('is signed with one decimal', () => {
    expect(rateChangePercent('1975', '1960')).toBe('0.8')
    expect(rateChangePercent('1936.48', '1960')).toBe('-1.2')
    expect(rateChangePercent('1960', '1960')).toBe('0.0')
  })
})

describe('revaluationDigest', () => {
  const preview = {
    rates: [{ currency: 'GBP', chosen: { id: 'rate-1' } }],
    units: [
      { key: 'a:GBP', difference: '189000.00' },
      { key: 'b:GBP:s', difference: '0.00' },
    ],
  }

  it('is short and stable, and changes with any rate, unit or difference', () => {
    const digest = revaluationDigest(preview)
    expect(digest).toMatch(/^2:[0-9a-f]{16}$/)
    expect(revaluationDigest(structuredClone(preview))).toBe(digest)
    const otherRate = { ...preview, rates: [{ currency: 'GBP', chosen: { id: 'rate-2' } }] }
    const otherDiff = {
      ...preview,
      units: [
        { key: 'a:GBP', difference: '189000.01' },
        preview.units[1] ?? { key: '', difference: null },
      ],
    }
    expect(revaluationDigest(otherRate)).not.toBe(digest)
    expect(revaluationDigest(otherDiff)).not.toBe(digest)
  })
})

describe('rate inputs', () => {
  it('keeps six decimals and refuses zero', () => {
    const ok = addFxRateInput.parse({
      currency: 'GBP',
      date: '2026-12-31',
      rate: '1975',
      source: 'cbn_official',
    })
    expect(ok).toMatchObject({ rate: '1975.000000', confirmJump: false })
    const zero = addFxRateInput.safeParse({
      currency: 'GBP',
      date: '2026-12-31',
      rate: '0',
      source: 'bank',
    })
    expect(zero.success).toBe(false)
    const naira = addFxRateInput.safeParse({
      currency: 'NGN',
      date: '2026-12-31',
      rate: '1',
      source: 'bank',
    })
    expect(naira.success).toBe(false)
  })

  it('asks for a withdraw reason of at least 3 characters', () => {
    const id = '019b5a00-0000-7000-8000-000000000001'
    expect(withdrawFxRateInput.safeParse({ id, version: 1, reason: ' ab ' }).success).toBe(false)
    expect(
      withdrawFxRateInput.parse({ id, version: 1, reason: 'Typed 1,975 for 1,957' }).reason,
    ).toBe('Typed 1,975 for 1,957')
  })
})

describe('the FX rules files', () => {
  it('never use JS numbers for money or rates', () => {
    const forbidden = /\b(parseFloat|parseInt|Math\.\w+|toPrecision)\b|\bNumber\(/
    const lines = readFileSync(`${import.meta.dirname}/fx.ts`, 'utf8')
      .split('\n')
      .filter((line) => forbidden.test(line) && !line.trim().startsWith('//'))
    expect(lines).toEqual([])
  })
})

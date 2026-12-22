import { describe, expect, it } from 'vitest'
import { expandUnitRange, normaliseUnitNumber, unitNumberKey } from './units'

describe('expandUnitRange', () => {
  it('lists A-01 to A-20 as 20 units, keeping the zero padding', () => {
    const range = expandUnitRange('A-01', 'A-20')
    expect(range).toMatchObject({ ok: true })
    if (!range.ok) return
    expect(range.numbers).toHaveLength(20)
    expect(range.numbers[0]).toBe('A-01')
    expect(range.numbers[9]).toBe('A-10')
    expect(range.numbers[19]).toBe('A-20')
  })

  it("keeps From's width: 1 to 9 unpadded, 01 to 10 padded", () => {
    expect(expandUnitRange('1', '9')).toEqual({
      ok: true,
      numbers: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
    })
    const padded = expandUnitRange('01', '10')
    expect(padded.ok && padded.numbers).toEqual([
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
      '07',
      '08',
      '09',
      '10',
    ])
    const grown = expandUnitRange('8', '11')
    expect(grown.ok && grown.numbers).toEqual(['8', '9', '10', '11'])
  })

  it('refuses To before From, and different prefixes', () => {
    expect(expandUnitRange('A-20', 'A-01')).toEqual({ ok: false, reason: 'range_invalid' })
    expect(expandUnitRange('A-01', 'B-20')).toEqual({ ok: false, reason: 'range_invalid' })
    expect(expandUnitRange('A-01', 'A-X')).toEqual({ ok: false, reason: 'range_invalid' })
    expect(expandUnitRange('Corner', 'Corner2')).toEqual({ ok: false, reason: 'range_invalid' })
  })

  it('ranges over the last number of a number with a slash, like 12/3', () => {
    const range = expandUnitRange('12/3', '12/5')
    expect(range.ok && range.numbers).toEqual(['12/3', '12/4', '12/5'])
  })

  it('is one unit without To, upper-cased, and any case matches the prefix', () => {
    expect(expandUnitRange('a-14')).toEqual({ ok: true, numbers: ['A-14'] })
    expect(expandUnitRange('Corner')).toEqual({ ok: true, numbers: ['CORNER'] })
    const range = expandUnitRange('a-1', 'A-3')
    expect(range.ok && range.numbers).toEqual(['A-1', 'A-2', 'A-3'])
  })

  it('refuses 501 units, and allows exactly 500', () => {
    expect(expandUnitRange('1', '501')).toEqual({ ok: false, reason: 'too_many_units' })
    const max = expandUnitRange('1', '500')
    expect(max.ok && max.numbers.length).toBe(500)
  })

  it('refuses numbers that would pass 12 characters', () => {
    expect(expandUnitRange('BLOCKA-ROW-9', 'BLOCKA-ROW-10')).toEqual({
      ok: false,
      reason: 'range_invalid',
    })
  })
})

describe('unit numbers', () => {
  it('normalises what people type and compares ignoring case', () => {
    expect(normaliseUnitNumber(' a-14 ')).toBe('A-14')
    expect(unitNumberKey('A-14')).toBe(unitNumberKey('a-14'))
  })
})

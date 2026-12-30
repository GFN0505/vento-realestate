import { describe, expect, it } from 'vitest'
import { VG } from './taxes.fixture'
import { parsePeriodToken, periodToken, shiftMonth, validateTaxesSearch } from './taxes-search'

describe('Taxes’ address', () => {
  it('names a period by its company and tax office, and reads it back', () => {
    expect(periodToken({ entityId: VG, authority: 'nrs', state: null })).toBe(`${VG}~nrs`)
    expect(parsePeriodToken(`${VG}~nrs`)).toEqual({ entityId: VG, authority: 'nrs', state: null })
    expect(parsePeriodToken(`${VG}~Ogun`)).toEqual({
      entityId: VG,
      authority: 'state',
      state: 'Ogun',
    })
    expect(parsePeriodToken(`${VG}~Cross River`)?.state).toBe('Cross River')
  })

  it('drops a token that isn’t a company and a Nigerian state', () => {
    expect(parsePeriodToken(`${VG}~Texas`)).toBeNull()
    expect(parsePeriodToken('not-a-company~nrs')).toBeNull()
    expect(parsePeriodToken(undefined)).toBeNull()
  })

  it('keeps only what it understands', () => {
    expect(
      validateTaxesSearch({
        month: '2026-13',
        sheet: 'pay',
        filter: 'all',
        page: '2',
        notes: 'x',
        period: `${VG}~nrs`,
      }),
    ).toEqual({
      month: undefined,
      payments: undefined,
      filter: undefined,
      page: 2,
      notes: undefined,
      sheet: undefined,
      period: `${VG}~nrs`,
      remittance: undefined,
    })
    expect(validateTaxesSearch({ month: '2026-12', sheet: 'remit', filter: 'left' })).toMatchObject(
      { month: '2026-12', sheet: 'remit', filter: 'left' },
    )
  })

  it('moves a month either way across the year end', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2026-06', -18)).toBe('2024-12')
  })
})

import { describe, expect, it } from 'vitest'
import { ledgerPresets, monthEndOf, trialBalanceFrom, yearStartOf } from './periods'

// The report periods (Finance slice 4 plan §4 `periods.ts`, decision 0072).

describe('yearStartOf', () => {
  it('starts a calendar year on 1 January', () => {
    expect(yearStartOf('2026-12-25', 1)).toBe('2026-01-01')
    expect(yearStartOf('2026-01-01', 1)).toBe('2026-01-01')
  })

  it('starts an April year in the year before until April', () => {
    expect(yearStartOf('2026-03-31', 4)).toBe('2025-04-01')
    expect(yearStartOf('2026-04-01', 4)).toBe('2026-04-01')
    expect(yearStartOf('2026-12-25', 4)).toBe('2026-04-01')
  })

  it('refuses a month outside 1 to 12', () => {
    expect(() => yearStartOf('2026-12-25', 0)).toThrow()
    expect(() => yearStartOf('2026-12-25', 13)).toThrow()
  })
})

describe('trialBalanceFrom', () => {
  const S = '2026-11-30'

  it('starts the day after the books’ start when it falls in the period, so openings are Opening', () => {
    expect(trialBalanceFrom('2026-12-25', 'year', 1, S)).toBe('2026-12-01')
  })

  it('keeps the period’s start as at the start day: the opening entry is movement', () => {
    expect(trialBalanceFrom(S, 'year', 1, S)).toBe('2026-01-01')
    expect(trialBalanceFrom('2026-11-15', 'year', 1, S)).toBe('2026-01-01')
  })

  it('starts the next year on its first day once the start is behind it', () => {
    expect(trialBalanceFrom('2027-02-10', 'year', 1, S)).toBe('2027-01-01')
    expect(trialBalanceFrom('2027-02-10', 'year', 4, S)).toBe('2026-12-01')
    expect(trialBalanceFrom('2027-05-10', 'year', 4, S)).toBe('2027-04-01')
  })

  it('starts a month on its first day', () => {
    expect(trialBalanceFrom('2026-12-25', 'month', 1, S)).toBe('2026-12-01')
    expect(trialBalanceFrom('2027-02-10', 'month', 1, S)).toBe('2027-02-01')
    expect(trialBalanceFrom('2026-11-30', 'month', 1, S)).toBe('2026-11-01')
  })

  it('uses the period’s start when the books haven’t a start', () => {
    expect(trialBalanceFrom('2026-12-25', 'year', 1, null)).toBe('2026-01-01')
  })
})

describe('ledgerPresets', () => {
  it('offers this month, last month, year to date and since the books started', () => {
    expect(ledgerPresets('2026-12-25', '2026-11-30', 1)).toEqual([
      { key: 'this_month', label: 'This month', from: '2026-12-01', to: '2026-12-25' },
      { key: 'last_month', label: 'Last month', from: '2026-11-01', to: '2026-11-30' },
      { key: 'year_to_date', label: 'Year to date', from: '2026-12-01', to: '2026-12-25' },
      {
        key: 'since_start',
        label: 'Since the books started',
        from: '2026-11-30',
        to: '2026-12-25',
      },
    ])
  })

  it('crosses the year for January’s last month and leaves out a start not set', () => {
    expect(ledgerPresets('2027-01-10', null, 1)).toEqual([
      { key: 'this_month', label: 'This month', from: '2027-01-01', to: '2027-01-10' },
      { key: 'last_month', label: 'Last month', from: '2026-12-01', to: '2026-12-31' },
      { key: 'year_to_date', label: 'Year to date', from: '2027-01-01', to: '2027-01-10' },
    ])
  })
})

describe('monthEndOf', () => {
  it('knows leap years and December', () => {
    expect(monthEndOf('2028-02-10')).toBe('2028-02-29')
    expect(monthEndOf('2026-12-01')).toBe('2026-12-31')
  })
})

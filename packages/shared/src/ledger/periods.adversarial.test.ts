import { describe, expect, it } from 'vitest'
import { addDays } from '../projects/days'
import { ledgerPresets, monthEndOf, monthStartOf, trialBalanceFrom, yearStartOf } from './periods'

// Boundary maths of the report periods (decision 0072), over every start month and a leap cycle.

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const DAYS = Array.from({ length: 1100 }, (_, i) => addDays('2027-01-01', i))

describe('yearStartOf at every boundary', () => {
  it.each(MONTHS)('starts a year within the twelve months before any day (month %i)', (m) => {
    for (const day of DAYS) {
      const start = yearStartOf(day, m)
      const nextYear = `${Number(start.slice(0, 4)) + 1}${start.slice(4)}`
      expect(start <= day && day < nextYear, `${day} → ${start}`).toBe(true)
      expect(start.slice(5)).toBe(`${String(m).padStart(2, '0')}-01`)
    }
  })

  it('keeps a start month later than today’s in the year before', () => {
    expect(yearStartOf('2027-01-01', 12)).toBe('2026-12-01')
    expect(yearStartOf('2026-11-30', 12)).toBe('2025-12-01')
    expect(yearStartOf('2028-02-29', 3)).toBe('2027-03-01')
    expect(yearStartOf('2028-03-01', 3)).toBe('2028-03-01')
  })

  it('refuses a month that isn’t a whole number', () => {
    expect(() => yearStartOf('2026-12-25', 1.5)).toThrow()
    expect(() => yearStartOf('2026-12-25', Number.NaN)).toThrow()
  })
})

describe('month boundaries', () => {
  it('knows the century leap rules and 31st-day months', () => {
    expect(monthEndOf('2000-02-01')).toBe('2000-02-29')
    expect(monthEndOf('2100-02-01')).toBe('2100-02-28')
    expect(monthEndOf('2027-01-31')).toBe('2027-01-31')
    expect(monthStartOf('2028-02-29')).toBe('2028-02-01')
  })
})

describe('periods around the books’ start', () => {
  it('moves a month view past a start on the first of the month only once the day is behind it', () => {
    expect(trialBalanceFrom('2026-12-01', 'month', 1, '2026-12-01')).toBe('2026-12-01')
    expect(trialBalanceFrom('2026-12-02', 'month', 1, '2026-12-01')).toBe('2026-12-02')
  })

  it('doesn’t move a period for a start the day before it', () => {
    expect(trialBalanceFrom('2027-01-31', 'year', 1, '2026-12-31')).toBe('2027-01-01')
    expect(trialBalanceFrom('2028-03-01', 'month', 1, '2028-02-29')).toBe('2028-03-01')
  })

  it('never offers a preset that starts after it ends', () => {
    const starts = [null, '2027-01-31', '2027-02-28', '2028-02-29', '2027-03-31', '2027-12-31']
    for (const start of starts) {
      for (const today of DAYS.filter((d, i) => i % 7 === 0 || d === start)) {
        for (const p of ledgerPresets(today, start, 4)) {
          expect(p.from <= p.to, `${start} ${today} ${p.key}`).toBe(true)
        }
      }
    }
  })

  it('leaves out "since the books started" for a start still ahead', () => {
    const keys = ledgerPresets('2026-12-25', '2026-12-31', 1).map((p) => p.key)
    expect(keys).toEqual(['this_month', 'last_month', 'year_to_date'])
  })
})

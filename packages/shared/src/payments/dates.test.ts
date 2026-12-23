import { describe, expect, it } from 'vitest'
import { addMonthsKeepDay, firstOnPlanDayAfter, isCalendarDay, lagosMonthOf } from './dates'

describe('addMonthsKeepDay', () => {
  it('keeps the first date’s day, clamped to each month’s end, never drifting', () => {
    expect([0, 1, 2, 3, 13].map((k) => addMonthsKeepDay('2027-01-31', k))).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2028-02-29',
    ])
  })

  it('crosses years in both directions', () => {
    expect(addMonthsKeepDay('2026-12-14', 1)).toBe('2027-01-14')
    expect(addMonthsKeepDay('2026-12-14', 24)).toBe('2028-12-14')
    expect(addMonthsKeepDay('2027-01-14', -1)).toBe('2026-12-14')
    expect(addMonthsKeepDay('2026-12-14', 120)).toBe('2036-12-14')
  })

  it('knows century leap years', () => {
    expect(addMonthsKeepDay('2100-01-29', 1)).toBe('2100-02-28')
    expect(addMonthsKeepDay('2000-01-29', 1)).toBe('2000-02-29')
  })

  it('refuses part months and a malformed day', () => {
    expect(() => addMonthsKeepDay('2027-01-31', 1.5)).toThrow(RangeError)
    expect(() => addMonthsKeepDay('31/01/2027', 1)).toThrow(RangeError)
  })
})

describe('isCalendarDay', () => {
  it('tells real days from impossible ones', () => {
    expect(isCalendarDay('2028-02-29')).toBe(true)
    expect(isCalendarDay('2027-02-29')).toBe(false)
    expect(isCalendarDay('2027-04-31')).toBe(false)
    expect(isCalendarDay('2027-13-01')).toBe(false)
  })
})

describe('firstOnPlanDayAfter', () => {
  it('finds the plan’s day strictly after today, from an anchor before or after it', () => {
    expect(firstOnPlanDayAfter('2026-05-01', '2026-12-20')).toBe('2027-01-01')
    expect(firstOnPlanDayAfter('2026-05-01', '2026-12-01')).toBe('2027-01-01')
    expect(firstOnPlanDayAfter('2026-05-01', '2026-11-30')).toBe('2026-12-01')
    expect(firstOnPlanDayAfter('2027-06-14', '2026-12-20')).toBe('2027-01-14')
  })

  it('keeps a month-end day counted from the anchor', () => {
    expect(firstOnPlanDayAfter('2027-01-31', '2027-02-10')).toBe('2027-02-28')
    expect(firstOnPlanDayAfter('2027-01-31', '2027-02-28')).toBe('2027-03-31')
    expect(firstOnPlanDayAfter('2027-01-31', '2027-12-31')).toBe('2028-01-31')
  })
})

describe('lagosMonthOf', () => {
  it('is this month to today, and last month whole', () => {
    expect(lagosMonthOf('2026-12-23', 0)).toEqual({ from: '2026-12-01', to: '2026-12-23' })
    expect(lagosMonthOf('2026-12-23', -1)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('crosses the year on 1 January and ends on 31 December', () => {
    expect(lagosMonthOf('2027-01-01', 0)).toEqual({ from: '2027-01-01', to: '2027-01-01' })
    expect(lagosMonthOf('2027-01-01', -1)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(lagosMonthOf('2026-12-31', 0)).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('knows February in leap years', () => {
    expect(lagosMonthOf('2028-03-31', -1)).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(lagosMonthOf('2027-03-01', -1)).toEqual({ from: '2027-02-01', to: '2027-02-28' })
  })

  it('refuses a month ahead', () => {
    expect(() => lagosMonthOf('2026-12-23', 1)).toThrow(RangeError)
  })
})

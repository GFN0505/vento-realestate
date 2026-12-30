import { describe, expect, it } from 'vitest'
import { dueOn, dueState, monthKeyOf, monthStart, nextMonthStart, periodOf } from './taxes-maths'
import { periodLabel } from './taxes-words'

// WHT periods and due dates (Finance slice 10 plan §9 Shared). The due day is passed in, as the
// rule's value would be: 21 for the NRS and 30 for a state IRS are only the seeded rows.

describe('a payment’s period', () => {
  it('is the first day of its paid-on month, across month and year ends', () => {
    expect(periodOf('2026-12-31')).toBe('2026-12-01')
    expect(periodOf('2027-01-01')).toBe('2027-01-01')
    expect(periodOf('2028-02-29')).toBe('2028-02-01')
    expect(nextMonthStart('2026-12-20')).toBe('2027-01-01')
    expect(monthStart('2026-12')).toBe('2026-12-01')
    expect(monthKeyOf('2026-12-01')).toBe('2026-12')
  })

  it('reads as the month and year', () => {
    expect(periodLabel('2026-12-01')).toBe('December 2026')
  })
})

describe('the due date', () => {
  it('is the day of the next month the rule names', () => {
    expect(dueOn('2026-12-01', 21)).toBe('2027-01-21')
    expect(dueOn('2026-12-01', 30)).toBe('2027-01-30')
    expect(dueOn('2026-11-01', 1)).toBe('2026-12-01')
  })

  it('is the month’s last day when the month is shorter', () => {
    expect(dueOn('2027-01-01', 30)).toBe('2027-02-28')
    expect(dueOn('2028-01-01', 30)).toBe('2028-02-29')
    expect(dueOn('2027-03-01', 31)).toBe('2027-04-30')
  })

  it('refuses a day that isn’t a day of the month', () => {
    expect(() => dueOn('2026-12-01', 0)).toThrow()
    expect(() => dueOn('2026-12-01', 32)).toThrow()
    expect(() => dueOn('2026-12-01', 21.5)).toThrow()
  })
})

describe('where a period stands', () => {
  const due = '2027-01-21'

  it('is due, then due soon within 7 days, due today included', () => {
    expect(dueState(due, '2027-01-13', '1.00', null)).toEqual({ state: 'due', days: 8 })
    expect(dueState(due, '2027-01-14', '1.00', null)).toEqual({ state: 'due_soon', days: 7 })
    expect(dueState(due, due, '1.00', null)).toEqual({ state: 'due_soon', days: 0 })
  })

  it('is overdue the day after', () => {
    expect(dueState(due, '2027-01-22', '0.01', null)).toEqual({ state: 'overdue', days: 1 })
  })

  it('is remitted, and late only when remitted after the due day', () => {
    expect(dueState(due, '2027-02-01', '0.00', due)).toEqual({ state: 'remitted', days: null })
    expect(dueState(due, '2027-02-01', '0.00', '2027-01-25')).toEqual({
      state: 'remitted_late',
      days: 4,
    })
  })

  it('without a due-date rule, anything left is due with no days', () => {
    expect(dueState(null, '2027-03-01', '40000.00', null)).toEqual({ state: 'due', days: null })
    expect(dueState(null, '2027-03-01', '0.00', '2027-01-25')).toEqual({
      state: 'remitted',
      days: null,
    })
  })
})

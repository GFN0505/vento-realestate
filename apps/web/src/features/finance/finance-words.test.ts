import { describe, expect, it } from 'vitest'
import { isThisMonthRange, rangeText } from './finance-words'

describe('Receipts date chip', () => {
  it('names a whole month by its name', () => {
    expect(rangeText('2026-11-01', '2026-11-30')).toBe('November 2026')
  })

  it('says this month so far as a span of days', () => {
    expect(rangeText('2026-12-01', '2026-12-23')).toBe('1–23 Dec 2026')
  })

  it('spans months and years in full where needed', () => {
    expect(rangeText('2026-11-28', '2026-12-03')).toBe('28 Nov – 3 Dec 2026')
    expect(rangeText('2026-12-28', '2027-01-03')).toBe('28 Dec 2026 – 3 Jan 2027')
  })

  it('reads one end alone', () => {
    expect(rangeText('2026-12-01', undefined)).toBe('From 1 Dec 2026')
    expect(rangeText(undefined, '2026-12-23')).toBe('Until 23 Dec 2026')
    expect(rangeText(undefined, undefined)).toBe('')
  })
})

describe('Receipts month line', () => {
  const today = '2026-12-23'
  it('describes no days picked, and this month from the 1st through today', () => {
    expect(isThisMonthRange({}, today)).toBe(true)
    expect(isThisMonthRange({ from: '2026-12-01', to: today }, today)).toBe(true)
    expect(isThisMonthRange({ from: '2026-12-01' }, today)).toBe(true)
  })

  it('doesn’t describe any other days', () => {
    expect(isThisMonthRange({ from: '2026-11-01', to: '2026-11-30' }, today)).toBe(false)
    expect(isThisMonthRange({ from: '2026-12-05', to: today }, today)).toBe(false)
    expect(isThisMonthRange({ from: '2026-12-01', to: '2026-12-10' }, today)).toBe(false)
    expect(isThisMonthRange({ to: today }, today)).toBe(false)
  })
})

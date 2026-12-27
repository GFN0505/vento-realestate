import { describe, expect, it } from 'vitest'
import {
  firstLockableOn,
  lockableThrough,
  reopenableFrom,
  reopenTarget,
  spanOf,
} from './month-lock'
import { monthLockedMessage, openingPositionsLockedMessage } from './words'

// Month locking's date rules (Finance slice 6 plan §2, §4): month-ends, leap years, year ends.

describe('the months a company can lock', () => {
  it('offers a month-end only once its month has ended', () => {
    expect(lockableThrough('2026-12-31', '2026-11-30', null)).toEqual([])
    expect(lockableThrough('2027-01-01', '2026-11-30', null)).toEqual(['2026-12-31'])
  })

  it('offers 29 February in a leap year and 28 February otherwise', () => {
    expect(lockableThrough('2028-03-01', '2027-12-31', '2028-01-31')).toEqual(['2028-02-29'])
    expect(lockableThrough('2027-03-01', '2026-12-31', '2027-01-31')).toEqual(['2027-02-28'])
  })

  it('caps the offer at the 24 oldest months', () => {
    const offered = lockableThrough('2030-06-01', '2026-11-30', null)
    expect(offered).toHaveLength(24)
    expect([offered[0], offered[23]]).toEqual(['2026-12-31', '2028-11-30'])
  })

  it('says the day the first month can be locked', () => {
    expect(firstLockableOn('2026-11-30', null)).toBe('2027-01-01')
    expect(firstLockableOn('2027-12-31', '2028-01-31')).toBe('2028-03-01')
  })
})

describe('the span and the reopen', () => {
  it('covers a span across a year end', () => {
    expect(spanOf('2026-11-30', '2026-09-30', '2027-01-31')).toEqual({
      from: '2026-12-01',
      through: '2027-01-31',
      label: 'December 2026–January 2027',
    })
  })

  it('reopens to the month-end before, 29 February in a leap year', () => {
    expect(reopenTarget('2028-03-01', '2027-12-31')).toBe('2028-02-29')
    expect(reopenTarget('2028-01-01', '2027-12-31')).toBeNull()
  })

  it('lists the months that can be reopened, latest first, never the start’s own', () => {
    expect(reopenableFrom('2026-11-30', '2027-01-31').map((m) => m.from)).toEqual([
      '2027-01-01',
      '2026-12-01',
    ])
  })

  it('words opening positions refused by a lock, naming the first month that can be reopened', () => {
    expect(
      openingPositionsLockedMessage('Victoria Gardens Dev. Ltd', '2027-01-31', '2026-11-30'),
    ).toBe(
      "Victoria Gardens Dev. Ltd's books are locked through 31 Jan 2027. Record this money as receipts, or ask for December to be reopened.",
    )
  })

  it('words a locked 29 February', () => {
    expect(monthLockedMessage('Acme Ltd', '2028-02-29', '2028-02-29')).toBe(
      'February 2028 is locked for Acme Ltd. Date it in March or ask for February to be reopened.',
    )
  })
})

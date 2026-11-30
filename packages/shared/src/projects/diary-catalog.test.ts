import { describe, expect, it } from 'vitest'
import {
  clampDeviceClock,
  DIARY_PHRASE_KEYS,
  DIARY_PHRASES,
  entryDateWindow,
  hoursToMinutes,
  isEntryDateAllowed,
  isSunday,
  longWaitHours,
  roundCoordinate,
  TIME_LOST_CHIPS,
  timeLostText,
  waitedTooLong,
  weekStartOf,
  workersToday,
} from './diary-catalog'

const at = (iso: string) => new Date(iso)

describe('workersToday', () => {
  it('sums each area’s latest count, Site-wide counting as one area', () => {
    expect(
      workersToday([
        { id: 'a1', areaId: 'A', workers: 30, savedAt: '2026-11-30T07:00:00Z' },
        { id: 'a2', areaId: 'A', workers: 42, savedAt: '2026-11-30T12:00:00Z' },
        { id: 'b1', areaId: 'B', workers: 12, savedAt: '2026-11-30T08:00:00Z' },
        { id: 's1', areaId: null, workers: 5, savedAt: '2026-11-30T09:00:00Z' },
        { id: 's2', areaId: null, workers: 7, savedAt: '2026-11-30T10:00:00Z' },
      ]),
    ).toBe(42 + 12 + 7)
  })

  it('takes the count saved last on the phone, not the one that synced last', () => {
    expect(
      workersToday([
        { id: 'late-sync', areaId: 'A', workers: 40, savedAt: at('2026-11-30T07:00:00Z') },
        { id: 'afternoon', areaId: 'A', workers: 44, savedAt: at('2026-11-30T15:00:00Z') },
      ]),
    ).toBe(44)
  })

  it('is 0 with no entries', () => {
    expect(workersToday([])).toBe(0)
  })
})

describe('time lost', () => {
  it('maps the chips to minutes: half day 4 h, full day 8 h', () => {
    expect(TIME_LOST_CHIPS.map((c) => [c.label, c.minutes])).toEqual([
      ['1 h', 60],
      ['2 h', 120],
      ['Half day', 240],
      ['Full day', 480],
    ])
  })

  it('takes typed hours in halves up to 24', () => {
    expect(hoursToMinutes(3.5)).toBe(210)
    expect(hoursToMinutes(24)).toBe(1440)
    expect(hoursToMinutes(0.5)).toBe(30)
    expect(hoursToMinutes(0.25)).toBeNull()
    expect(hoursToMinutes(24.5)).toBeNull()
    expect(hoursToMinutes(0)).toBeNull()
  })

  it('reads as the feed says it', () => {
    expect([480, 240, 120, 210].map(timeLostText)).toEqual(['full day', 'half day', '2 h', '3.5 h'])
  })
})

describe('phrases', () => {
  it('has twelve keys, the spec’s four first', () => {
    expect(DIARY_PHRASE_KEYS).toHaveLength(12)
    expect(DIARY_PHRASE_KEYS.slice(0, 4).map((k) => DIARY_PHRASES[k])).toEqual([
      'Concrete pour',
      'Blockwork',
      'Materials delivered',
      'Inspection passed',
    ])
  })
})

describe('entry dates and the phone’s clock', () => {
  it('allows the Lagos day it was saved on the phone and the 7 before it', () => {
    // 23:30 UTC on 29 Nov is 00:30 on 30 Nov in Lagos.
    const saved = at('2026-11-29T23:30:00Z')
    expect(entryDateWindow(saved)).toEqual({ from: '2026-11-23', to: '2026-11-30' })
    expect(isEntryDateAllowed('2026-11-23', saved)).toBe(true)
    expect(isEntryDateAllowed('2026-11-22', saved)).toBe(false)
    expect(isEntryDateAllowed('2026-12-01', saved)).toBe(false)
  })

  it('clamps a clock more than 10 minutes ahead and flags it; trusts one behind when queued', () => {
    const received = at('2026-11-30T12:00:00Z')
    expect(clampDeviceClock(at('2026-11-30T12:30:00Z'), received, true)).toEqual({
      savedOnDeviceAt: received,
      adjusted: true,
    })
    expect(clampDeviceClock(at('2026-11-30T12:05:00Z'), received, false)).toEqual({
      savedOnDeviceAt: received,
      adjusted: false,
    })
    const early = at('2026-11-21T08:00:00Z')
    expect(clampDeviceClock(early, received, true)).toEqual({
      savedOnDeviceAt: early,
      adjusted: false,
    })
  })

  it('treats an unqueued save more than 10 minutes behind as saved on arrival', () => {
    const received = at('2026-11-30T12:00:00Z')
    expect(clampDeviceClock(at('2026-11-30T11:51:00Z'), received, false)).toEqual({
      savedOnDeviceAt: at('2026-11-30T11:51:00Z'),
      adjusted: false,
    })
    expect(clampDeviceClock(at('2026-11-21T08:00:00Z'), received, false)).toEqual({
      savedOnDeviceAt: received,
      adjusted: true,
    })
  })

  it('refuses a wait over 30 days and reports one over 24 hours in whole hours', () => {
    const received = at('2026-11-30T12:00:00Z')
    expect(waitedTooLong(at('2026-10-31T12:00:00Z'), received)).toBe(false)
    expect(waitedTooLong(at('2026-10-31T11:59:00Z'), received)).toBe(true)
    expect(longWaitHours(at('2026-11-29T12:00:00Z'), received)).toBeNull()
    expect(longWaitHours(at('2026-11-28T09:30:00Z'), received)).toBe(50)
  })

  it('rounds a coordinate to 4 decimal places', () => {
    expect(roundCoordinate(6.469_849)).toBe('6.4698')
    expect(roundCoordinate(-179.999_96)).toBe('-180.0000')
  })
})

describe('weeks and Sundays', () => {
  it('starts the week on Monday and knows a Sunday', () => {
    expect(weekStartOf('2026-11-30')).toBe('2026-11-30')
    expect(weekStartOf('2026-12-06')).toBe('2026-11-30')
    expect(isSunday('2026-11-29')).toBe(true)
    expect(isSunday('2026-11-30')).toBe(false)
  })
})

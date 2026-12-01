import { describe, expect, it } from 'vitest'
import { msUntilLinksEnd } from './diary-queries'
import { validateDiarySearch } from './diary-search'
import {
  dayHeading,
  delayText,
  entryByline,
  feedSummary,
  groupByDay,
  loggedForText,
  syncText,
  workersText,
} from './feed-words'

const TODAY = '2026-11-30'
const ID = '0193a000-0000-7000-8000-000000000001'

describe("the site diary feed's words", () => {
  it('heads each day as Today, Yesterday or its weekday and date', () => {
    expect(dayHeading('2026-11-30', TODAY)).toBe('Today')
    expect(dayHeading('2026-11-29', TODAY)).toBe('Yesterday')
    expect(dayHeading('2026-11-28', TODAY)).toBe('Sat 28 Nov')
    expect(dayHeading('2025-12-31', TODAY)).toBe('Wed 31 Dec 2025')
  })

  it('groups entries by the day they are for, keeping the server order', () => {
    const rows = [
      { id: 'a', entryOn: '2026-11-30' },
      { id: 'b', entryOn: '2026-11-30' },
      { id: 'c', entryOn: '2026-11-28' },
    ]
    expect(groupByDay(rows)).toEqual([
      { day: '2026-11-30', rows: [rows[0], rows[1]] },
      { day: '2026-11-28', rows: [rows[2]] },
    ])
  })

  it('says when, who and where in one line, Site-wide without an area', () => {
    const row = { savedOnDeviceAt: '2026-11-30T06:42:00Z', author: { name: 'Halima Yusuf' } }
    expect(entryByline({ ...row, area: { id: ID, name: 'Block C' } })).toBe(
      '07:42 · Halima Yusuf · Block C',
    )
    expect(entryByline({ ...row, area: null })).toBe('07:42 · Halima Yusuf · Site-wide')
  })

  it('counts workers and names a delay with its time lost', () => {
    expect(workersText(42)).toBe('42 workers')
    expect(workersText(1)).toBe('1 worker')
    expect(delayText({ reason: 'materials', minutesLost: 480 })).toBe('Delay: materials · full day')
    expect(delayText({ reason: 'weather', minutesLost: 120 })).toBe('Delay: weather · 2 h')
  })

  it('says an entry was saved offline and when it synced', () => {
    const saved = '2026-11-30T07:14:00Z'
    expect(syncText({ queued: false, savedOnDeviceAt: saved, receivedAt: saved })).toBeNull()
    expect(
      syncText({ queued: true, savedOnDeviceAt: saved, receivedAt: '2026-11-30T17:02:00Z' }),
    ).toBe('Saved offline · synced 18:02')
    expect(
      syncText({ queued: true, savedOnDeviceAt: saved, receivedAt: '2026-12-02T08:05:00Z' }),
    ).toBe('Saved offline · synced 2 Dec, 09:05')
  })

  it('says when an entry was logged for an earlier day', () => {
    expect(loggedForText({ entryOn: '2026-11-30', savedOnDeviceAt: '2026-11-30T09:00:00Z' })).toBe(
      null,
    )
    expect(loggedForText({ entryOn: '2026-11-30', savedOnDeviceAt: '2026-12-02T09:00:00Z' })).toBe(
      'Logged on 2 Dec for 30 Nov',
    )
  })

  it("sums up the page's entries for its filter", () => {
    expect(feedSummary(128, 'all')).toBe('128 entries')
    expect(feedSummary(1, 'delays')).toBe('1 entry with delays')
    expect(feedSummary(3, 'mine')).toBe('3 entries by you')
  })
})

describe("the Site diary page's address", () => {
  it('keeps known filters, real dates and an entry id, and drops the rest', () => {
    expect(
      validateDiarySearch({ filter: 'issues', from: '2026-11-24', page: '2', entry: ID }),
    ).toEqual({ filter: 'issues', from: '2026-11-24', to: undefined, page: 2, entry: ID })
    expect(validateDiarySearch({ filter: 'all', from: '24 Nov', page: '1', entry: 'x' })).toEqual(
      {},
    )
  })
})

describe('thumbnail links', () => {
  it('refreshes a little before the 5-minute links end, never with none', () => {
    const now = Date.parse('2026-11-30T08:00:00Z')
    expect(msUntilLinksEnd(null, now)).toBeNull()
    expect(msUntilLinksEnd('2026-11-30T08:05:00Z', now)).toBe(255_000)
    expect(msUntilLinksEnd('2026-11-30T08:00:10Z', now)).toBe(0)
  })
})

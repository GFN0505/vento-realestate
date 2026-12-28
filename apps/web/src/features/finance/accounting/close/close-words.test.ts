import { describe, expect, it } from 'vitest'
import { orderedChecks } from './check-words'
import { check, company, HELD, lockedEvent } from './close.fixture'
import {
  afterReopenText,
  blockText,
  daysText,
  eventText,
  reopenSpanText,
  statusLine,
} from './close-words'

describe('Month locking words', () => {
  it('says the days a lock covers, within a month, a year and across years', () => {
    expect(daysText({ from: '2026-11-01', through: '2026-11-30' })).toBe('1–30 Nov 2026')
    expect(daysText({ from: '2026-10-01', through: '2026-11-30' })).toBe('1 Oct – 30 Nov 2026')
    expect(daysText({ from: '2026-12-01', through: '2027-01-31' })).toBe('1 Dec 2026 – 31 Jan 2027')
  })

  it('says where the lock stands, with who locked it last', () => {
    expect(statusLine(company())).toBe(
      'Locked through 31 Oct 2026 · locked 4 Nov 2026 by Aisha Bello',
    )
    expect(statusLine(company({ lockedThrough: null, history: [] }))).toBe(
      'Nothing locked yet. The books start on 1 Oct 2026.',
    )
    expect(statusLine(company({ state: 'not_started', ledgerStartOn: null }))).toBeNull()
  })

  it('dates a lock by its Lagos day, not its UTC one', () => {
    // 23:30 UTC on 30 Nov is 00:30 on 1 Dec in Lagos.
    const late = lockedEvent({ at: '2026-11-30T23:30:00Z' })
    expect(statusLine(company({ history: [late] }))).toBe(
      'Locked through 31 Oct 2026 · locked 1 Dec 2026 by Aisha Bello',
    )
    expect(eventText(late).line).toMatch(/^Locked 1 Dec 2026 by Aisha Bello/)
  })

  it('says why the month can’t be locked yet', () => {
    const waiting = company({ blocked: 'nothing_ended', lockable: [] })
    expect(blockText(waiting, '2026-12-31')).toBe(
      "December 2026 hasn't ended yet. You can lock it from 1 Jan 2027.",
    )
    const asked = company({
      blocked: 'reopen_waiting',
      reopenWaiting: {
        requestId: '01900000-0000-7000-8000-0000000000aa',
        from: '2026-10-01',
        by: 'Tunde Ola',
      },
    })
    expect(blockText(asked, '2026-11-30')).toBe(
      'Reopening from October 2026 is waiting for approval.',
    )
  })

  it('says what a reopen reopens and where the lock lands', () => {
    expect(reopenSpanText('2026-11-01', '2026-11-30')).toMatch(/^November 2026 reopens\. .* it's/)
    expect(reopenSpanText('2026-10-01', '2026-11-30')).toMatch(
      /^October and November 2026 reopen\. .* they're locked again/,
    )
    expect(afterReopenText('2026-11-01', '2026-09-30')).toBe('Locked through 31 Oct 2026')
    expect(afterReopenText('2026-10-01', '2026-09-30')).toBe('Nothing locked')
  })

  it('says a reopen by approval, and the only owner’s own', () => {
    const reopened = lockedEvent({
      kind: 'reopened',
      approvedBy: 'Olumide Bankole',
      at: '2026-12-03T09:00:00+01:00',
    })
    expect(eventText(reopened).line).toBe('Reopened 3 Dec 2026, approved by Olumide Bankole')
    expect(eventText({ ...reopened, approvedBy: null, noApprover: true }).line).toBe(
      'Reopened 3 Dec 2026, Aisha Bello as the only owner',
    )
    expect(eventText(lockedEvent({ openCount: 2 })).line).toBe(
      'Locked 4 Nov 2026 by Aisha Bello · 2 open items',
    )
  })

  it('lists open items first, then those that can’t be checked, then done', () => {
    const unchecked = check({ key: 'between_companies', state: 'unchecked' })
    expect(orderedChecks([check(), unchecked, HELD]).map((c) => c.state)).toEqual([
      'open',
      'unchecked',
      'done',
    ])
  })
})

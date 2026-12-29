import type { BooksRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  booksBadge,
  booksLine,
  caughtUpToast,
  postingLine,
  prefillReason,
  stoppedLine,
} from './books-words'
import { startOptions } from './start-options'

const row = (patch: Partial<BooksRow> = {}): BooksRow => ({
  entityId: '0190a000-0000-7000-8000-000000000001',
  companyName: 'Victoria Gardens Dev. Ltd',
  state: 'not_started',
  ledgerStartOn: null,
  suggestedStartOn: '2026-11-30',
  firstReceiptOn: '2026-12-03',
  firstReceiptNumber: 'RCT-0001',
  whtSmallCompany: false,
  vatOnCosts: 'add_to_cost',
  startedAt: null,
  lockedThrough: null,
  catchUp: null,
  version: 1,
  ...patch,
})

const catchUp = (patch: Partial<NonNullable<BooksRow['catchUp']>> = {}) => ({
  total: 214,
  done: 120,
  through: '2026-12-09',
  finished: false,
  stopped: null,
  ...patch,
})

describe('Books settings words', () => {
  it('says where each company stands', () => {
    expect(booksBadge(row()).label).toBe('Not started')
    expect(booksBadge(row({ state: 'sent' }))).toEqual({
      tone: 'amber',
      label: 'Waiting for approval',
    })
    const started = { state: 'started' as const, startedAt: '2026-12-24T10:00:00.000Z' }
    expect(booksBadge(row({ ...started, catchUp: catchUp() })).label).toBe('Posting · 120 of 214')
    expect(
      booksBadge(
        row({ ...started, catchUp: catchUp({ stopped: { at: '', label: 'x', message: 'y' } }) }),
      ).label,
    ).toBe('Posting stopped')
    expect(booksBadge(row({ ...started, catchUp: catchUp({ finished: true }) }))).toEqual({
      tone: 'emerald',
      label: 'Started',
    })
  })

  it('names the start, the catch-up and its stop', () => {
    expect(booksLine(row({ ledgerStartOn: '2026-11-30' }))).toBe('Start after 30 Nov 2026')
    expect(postingLine('2026-11-30', 120, 214)).toBe(
      'Posting records since 1 Dec 2026 · 120 of 214',
    )
    expect(
      stoppedLine({
        label: 'receipt RCT-0057',
        message: '1100-01 Wema Bank ··6789 is switched off for Victoria Gardens Dev. Ltd.',
      }),
    ).toBe(
      'Posting stopped at receipt RCT-0057: 1100-01 Wema Bank ··6789 is switched off for Victoria Gardens Dev. Ltd. Fix it and Vento Real Estate carries on.',
    )
    expect(caughtUpToast('2026-11-30', 214)).toBe('All 214 records since 1 Dec 2026 are posted')
  })

  it('gives the pre-fill its reason', () => {
    expect(prefillReason(row())).toBe(
      'Pre-filled: the month before the first receipt (RCT-0001 on 3 Dec 2026).',
    )
    expect(prefillReason(row({ firstReceiptOn: null, firstReceiptNumber: null }))).toBe(
      'Pre-filled: the last month-end before today.',
    )
  })
})

describe('start date choices', () => {
  it('offers month-ends before today, newest first, keeping an older saved date', () => {
    const options = startOptions('2026-12-25', ['2019-06-30'])
    expect(options[0]).toEqual({ value: '2026-11-30', label: '30 Nov 2026' })
    expect(options[1]?.value).toBe('2026-10-31')
    expect(options.some((o) => o.value === '2028-02-29')).toBe(false)
    expect(options.at(-1)?.value).toBe('2019-06-30')
  })

  it('never offers the month-end that is today', () => {
    expect(startOptions('2026-11-30')[0]?.value).toBe('2026-10-31')
  })
})

import { describe, expect, it } from 'vitest'
import { MAX_PAGE } from '../common/schemas'
import { accountLinesInput, listJournalsInput, signedTotal, trialBalanceInput } from './views'
import {
  booksPostingText,
  booksStoppedText,
  coveredReversalText,
  openingPositionSourceLabel,
  postedByText,
  postedEarlyForText,
  postedWithReversalText,
  reversedByText,
  reversesText,
  tooManyLinesToExportMessage,
} from './words'

// The ledger views' inputs and words (Finance slice 4 plan §4, §7; spec UI copy).

describe('ledger view inputs', () => {
  it('reaches line 1,000,000 of one account at the default 50 a page, past the lists’ cap', () => {
    const id = '01928f3c-0000-7000-8000-000000000001'
    const base = { entityId: id, accountId: id, from: '2026-01-01', to: '2026-12-31' }
    const last = accountLinesInput.parse({ ...base, page: 1_000_000 / 50 })
    expect(last).toMatchObject({ page: 20_000, pageSize: 50 })
    expect(20_000).toBeGreaterThan(MAX_PAGE)
    expect(accountLinesInput.parse({ ...base, page: 1_000_000, pageSize: 1 }).page).toBe(1_000_000)
    expect(accountLinesInput.safeParse({ ...base, page: 1_000_001 }).success).toBe(false)
  })

  it('pages journals by 50, up to 100, sorted by entry date', () => {
    const id = '01928f3c-0000-7000-8000-000000000001'
    expect(listJournalsInput.parse({ entityId: id })).toMatchObject({
      page: 1,
      pageSize: 50,
      sort: 'date',
    })
    expect(listJournalsInput.safeParse({ entityId: id, pageSize: 101 }).success).toBe(false)
    expect(listJournalsInput.safeParse({ entityId: id, q: 'x'.repeat(21) }).success).toBe(false)
  })

  it('reads the trial balance year to date with balances only, 500 a page', () => {
    const id = '01928f3c-0000-7000-8000-000000000001'
    expect(trialBalanceInput.parse({ entityId: id, asAt: '2026-12-25' })).toEqual({
      entityId: id,
      asAt: '2026-12-25',
      period: 'year',
      show: 'with_balance',
      page: 1,
      pageSize: 500,
    })
    expect(
      trialBalanceInput.safeParse({ entityId: id, asAt: '2026-12-25', from: '2026-01-01' }).success,
    ).toBe(false)
  })

  it('carries sums past numeric(14,2), signed, always with kobo', () => {
    expect(signedTotal.safeParse('-1234567890123456.78').success).toBe(true)
    expect(signedTotal.safeParse('12.5').success).toBe(false)
  })
})

describe('ledger view words', () => {
  it('words the reversal states', () => {
    expect(reversedByText('JE-0230', '9 Jan 2027')).toBe('Reversed by JE-0230 on 9 Jan 2027')
    expect(reversesText('JE-0214', '12 Dec 2026')).toBe('Reverses JE-0214 of 12 Dec 2026')
    expect(coveredReversalText('receipt RCT-0007', '28 Nov 2026', 'JE-0001')).toBe(
      'Reverses receipt RCT-0007 of 28 Nov 2026, which is in the opening balances (JE-0001). Posted as a new entry because there is no entry to mirror.',
    )
    expect(postedWithReversalText('JE-0102', 'RCT-0057')).toBe(
      'Posted together with its reversal JE-0102: RCT-0057 was reversed before the catch-up reached it.',
    )
    expect(postedEarlyForText('receipt', 'JE-0101')).toBe(
      'Its receipt posted just before it as JE-0101, out of date order.',
    )
    expect(postedEarlyForText('grn', 'JE-0101')).toBe(
      'Its goods received posted just before it as JE-0101, out of date order.',
    )
  })

  it('words who posted, the books’ state and the export cap', () => {
    expect(postedByText('12 Dec 2026, 10:41', 'Aisha Bello')).toBe(
      'Posted 12 Dec 2026, 10:41 by Aisha Bello',
    )
    expect(postedByText('12 Dec 2026, 10:41', null)).toBe('Posted automatically')
    expect(booksPostingText('1 Dec 2026', 120, 214)).toBe(
      "Still posting records since 1 Dec 2026 · 120 of 214. Figures will change until it's done.",
    )
    expect(booksStoppedText('receipt RCT-0057', 94)).toBe(
      'Posting stopped at receipt RCT-0057, so these figures are missing 94 records.',
    )
    expect(booksStoppedText('receipt RCT-0057', 1)).toContain('missing 1 record.')
    expect(tooManyLinesToExportMessage('64,210')).toBe(
      'Narrow the dates to export. This period has 64,210 lines.',
    )
    expect(openingPositionSourceLabel(null, true)).toBe(
      'Sales register import · removed by import undo',
    )
  })
})

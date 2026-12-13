import { describe, expect, it } from 'vitest'
import { combinedLeftOutLine, leftOutLine, listLine, sheetSubtitle } from './price-sheet-words'

const none = { blocked: 0, blocks: [], needsParcel: false, noPrice: 0 }

describe('the price sheet words', () => {
  it('says the project, the count and when, in Lagos time', () => {
    expect(
      sheetSubtitle({
        project: { id: 'p', name: 'Victoria Gardens Phase 2' },
        available: 18,
        total: 60,
        asAt: '2026-12-08T13:05:00.000Z',
      }),
    ).toBe('Victoria Gardens Phase 2 · 18 of 60 units available · prices as at 8 Dec 2026, 14:05')
  })

  it('says none are left out of how many, rather than that there are none', () => {
    expect(
      sheetSubtitle({
        project: { id: 'p', name: 'Lekki Pearl' },
        available: 0,
        total: 1,
        asAt: '2026-12-08T13:05:00.000Z',
      }),
    ).toMatch(/^Lekki Pearl · 0 of 1 unit available ·/)
  })

  it('names the list the prices come from', () => {
    expect(listLine({ name: 'Phase 2 prices', since: '2026-11-01' })).toBe(
      'From Phase 2 prices, current since 1 Nov 2026',
    )
  })

  it('says what was left out, and why, only when something was', () => {
    expect(leftOutLine(none)).toBeNull()
    expect(
      leftOutLine({
        ...none,
        blocked: 24,
        blocks: [{ parcel: 'Plot 22', what: 'caveat' }],
        noPrice: 3,
      }),
    ).toBe('Left out: 24 blocked by the caveat on Plot 22 · 3 without a price')
    // A parcel the viewer may not see is never named.
    expect(
      leftOutLine({ ...none, blocked: 5, blocks: [{ parcel: null, what: 'court case' }] }),
    ).toBe('Left out: 5 blocked by the court case')
  })

  it('names the projects the combined sheet leaves out', () => {
    expect(combinedLeftOutLine([])).toBeNull()
    expect(
      combinedLeftOutLine([
        { name: 'Parkview', reason: 'no_current_list' },
        { name: 'Lekki Pearl', reason: 'none_available' },
      ]),
    ).toBe('Left out: Parkview, no current price list · Lekki Pearl, nothing to sell')
  })
})

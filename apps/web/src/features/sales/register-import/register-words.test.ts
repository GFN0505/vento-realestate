import { describe, expect, it } from 'vitest'
import { lastMonthEnd, paidLine, stripLine, undoBody } from './register-words'

const summary = {
  units: { new: 238, existing: 0 },
  sales: 186,
  buyers: { new: 159, matched: 12 },
  paid: [{ currency: 'NGN' as const, amount: '40000000.00' }],
}

describe('register words', () => {
  it('reads the preview strip as the board does', () => {
    expect(
      stripLine({ ready: 226, needsFix: 12, skipped: 0, buyers: { new: 159, matched: 12 } }),
    ).toBe(
      '238 rows · 226 ready · 12 need fixing · 159 new buyers · 12 already in Vento Real Estate',
    )
  })

  it('leaves out what is zero, and counts skipped rows', () => {
    expect(stripLine({ ready: 1, needsFix: 0, skipped: 1, buyers: { new: 0, matched: 0 } })).toBe(
      '2 rows · 1 ready · 1 skipped',
    )
  })

  it('says what Undo removes, and that existing buyers stay', () => {
    expect(undoBody(summary)).toBe(
      'Removes the 238 units, 186 sales, 159 new buyers and paid to date this import added. Buyers already in Vento Real Estate stay.',
    )
  })

  it('says units already in Vento Real Estate go back to available', () => {
    expect(
      undoBody({
        ...summary,
        units: { new: 0, existing: 1 },
        buyers: { new: 1, matched: 0 },
        paid: [],
        sales: 1,
      }),
    ).toBe(
      'Removes 1 sale and 1 new buyer this import added. The unit that was already in Vento Real Estate goes back to available.',
    )
  })

  it('shows paid to date per currency', () => {
    expect(
      paidLine([
        { currency: 'NGN', amount: '40000000.00' },
        { currency: 'GBP', amount: '120000.00' },
      ]),
    ).toBe('₦40,000,000.00 · £120,000.00')
    expect(paidLine([])).toBeNull()
  })

  it('offers the end of last month as the paid-as-at date', () => {
    expect(lastMonthEnd('2026-12-15')).toBe('2026-11-30')
    expect(lastMonthEnd('2027-03-01')).toBe('2027-02-28')
    expect(lastMonthEnd('2027-01-10')).toBe('2026-12-31')
  })
})

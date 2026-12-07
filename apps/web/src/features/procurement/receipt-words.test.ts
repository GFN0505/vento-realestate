import { describe, expect, it } from 'vitest'
import { grnFixture } from './procurement.fixture'
import {
  arrivalWords,
  receiptMeta,
  receiptSummary,
  rejectWords,
  reversedWords,
  reverseWords,
} from './receipt-words'

describe('receipt words', () => {
  it('sums up a delivery in a line, with the unit as people say it', () => {
    const receipt = grnFixture()
    expect(receiptSummary(receipt)).toBe('1,180 bags accepted · 20 rejected')
    const more = { ...receipt, lines: [...receipt.lines, ...receipt.lines] }
    expect(receiptSummary(more)).toBe('1,180 bags accepted · 20 rejected · + 1 more line')
  })

  it('says how it reached Vento Real Estate: saved offline and synced, or recorded', () => {
    expect(arrivalWords(grnFixture())).toBe('Saved offline · synced 18:02')
    expect(arrivalWords(grnFixture({ queued: false }))).toBe('Recorded 3 Dec, 18:02')
    expect(receiptMeta(grnFixture())).toBe('Halima Yusuf · Saved offline · synced 18:02')
  })

  it('says why goods were turned away and who reversed a delivery', () => {
    expect(rejectWords({ rejectReason: 'damaged', rejectNote: 'Torn bags' })).toBe(
      'Damaged · Torn bags',
    )
    expect(rejectWords({ rejectReason: null, rejectNote: null })).toBeNull()
    expect(
      reversedWords({ reason: 'Wrong PO', by: { name: 'Kunle Ojo' }, at: '2026-12-04T09:00:00Z' }),
    ).toBe('Reversed by Kunle Ojo on 4 Dec · “Wrong PO”')
  })

  it('says what reversing takes back', () => {
    expect(reverseWords(grnFixture())).toBe(
      "1,180 bags come off PO-0007's received quantity and actual cost. The record stays, struck through, with your reason.",
    )
  })
})

import { describe, expect, it } from 'vitest'
import { between } from './between'
import {
  hiddenPairsText,
  REVERSAL_CHANGED_MESSAGE,
  reverseAccountSwitchedOffMessage,
  reverseDimensionMessage,
  untaggedText,
} from './words'

// Between companies' and Reverse journal's words (Finance slice 5 plan §4, §8), and the shape the
// web reads. An untagged intercompany balance can't be moved by a later posting (0100 requires
// the other company on every line, the mirror included), so its words offer no fix that would be
// refused.

describe('Between companies words', () => {
  it('fits the untagged line to where it came from, offering no fix that would be refused', () => {
    const opening = untaggedText(
      '₦12,000,000.00',
      'Due from related companies',
      'Parkview Homes Ltd',
      'opening_balance',
    )
    expect(opening).toBe(
      "₦12,000,000.00 on Due from related companies in Parkview Homes Ltd came in with the opening balances without naming the other company, so no pair counts it. Check it against the other company's books by hand.",
    )
    const posted = untaggedText('₦300.00', 'Due to related companies', 'Victoria Gardens', 'posted')
    expect(posted).toContain('was posted without naming the other company')
    for (const text of [opening, posted]) expect(text).not.toMatch(/Reverse it/)
  })

  it('counts hidden pairs in the singular and the plural', () => {
    expect(hiddenPairsText(1)).toBe('1 pair involves a company outside your access.')
    expect(hiddenPairsText(3)).toBe('3 pairs involve a company outside your access.')
  })

  it('takes untagged lines with their source, and refuses an unknown one', () => {
    const base = { asAt: '2026-12-15', pairs: [], hiddenPairs: 0, notStarted: [] }
    const line = {
      entityId: '019b5a00-0000-7000-8000-000000000001',
      name: 'Parkview Homes Ltd',
      accountName: '1710 Due from related companies',
      amount: '12000000.00',
    }
    expect(
      between.safeParse({ ...base, untagged: [{ ...line, source: 'opening_balance' }] }).success,
    ).toBe(true)
    expect(between.safeParse({ ...base, untagged: [{ ...line, source: 'receipt' }] }).success).toBe(
      false,
    )
  })
})

describe('Reverse journal words', () => {
  it('names the switched-off account and the company', () => {
    expect(reverseAccountSwitchedOffMessage('1240 Prepayments', 'Victoria Gardens Dev. Ltd')).toBe(
      '1240 Prepayments is switched off for Victoria Gardens Dev. Ltd. Switch it back on to reverse this journal.',
    )
  })

  it('says why a mirror can’t add a detail, and what to do instead', () => {
    expect(reverseDimensionMessage('1240 Prepayments', 'project')).toContain(
      'Post a correcting journal instead.',
    )
    expect(REVERSAL_CHANGED_MESSAGE).toContain('ask again')
  })
})

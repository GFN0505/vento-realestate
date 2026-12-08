import { describe, expect, it } from 'vitest'
import { buyersLine, SEGMENT_OPTIONS } from './buyers-words'

describe('buyersLine', () => {
  it('counts live buyers and what needs a look, for people who handle KYC', () => {
    expect(buyersLine({ notCollected: 1, pending: 1, verified: 3, flagged: 1 }, 6, false)).toBe(
      '6 buyers · 1 pending verification · 1 flagged · 1 without KYC',
    )
    expect(buyersLine({ notCollected: 0, pending: 0, verified: 1, flagged: 0 }, 1, false)).toBe(
      '1 buyer',
    )
  })

  it('says only how many without KYC access, and nothing for a filtered page', () => {
    expect(buyersLine(null, 6, false)).toBe('6 buyers')
    expect(buyersLine(null, 2, true)).toBeNull()
  })

  it('names every segment in words', () => {
    expect(SEGMENT_OPTIONS.map((o) => o.label)).toContain('Diaspora · UK')
  })
})

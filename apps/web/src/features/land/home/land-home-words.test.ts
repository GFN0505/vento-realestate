import { describe, expect, it } from 'vitest'
import { unitsBlockedLine } from './land-home-words'

describe('the blocking tile’s units line (Sales slice 1)', () => {
  it('counts the units on blocked land and their value', () => {
    expect(unitsBlockedLine({ count: 24, value: '600000000.00', unpriced: 0 })).toBe(
      '24 units · ₦600m',
    )
    expect(unitsBlockedLine({ count: 1, value: '25000000.00', unpriced: 0 })).toBe('1 unit · ₦25m')
  })

  it('says when none have a price, and stays away without Sales or units', () => {
    expect(unitsBlockedLine({ count: 3, value: '0.00', unpriced: 3 })).toBe(
      '3 units · no prices yet',
    )
    expect(unitsBlockedLine({ count: 0, value: '0.00', unpriced: 0 })).toBeNull()
    expect(unitsBlockedLine(null)).toBeNull()
  })
})

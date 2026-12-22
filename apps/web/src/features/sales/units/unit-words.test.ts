import { describe, expect, it } from 'vitest'
import {
  blockedLine,
  matchesStatus,
  sqm,
  statusWords,
  tilePrice,
  unitLook,
  unitsLine,
} from './unit-words'

const caveat = {
  encumbranceType: 'caveat' as const,
  parcelId: null,
  parcelName: 'Plot 22',
  reference: null,
}

describe('unit words', () => {
  it('reads an available unit on blocked land as Blocked, and a sale as Sold', () => {
    expect(unitLook('available', true)).toBe('blocked')
    expect(statusWords('available', true)).toBe('Blocked')
    expect(statusWords('available', false)).toBe('Available')
    expect(statusWords('subscribed', false)).toBe('Sold')
    expect(unitLook('allocated', false)).toBe('sold')
    // Only available units are blocked: a reservation keeps its word.
    expect(statusWords('reserved', true)).toBe('Reserved')
  })

  it('matches the Status chip, Sold covering every sold status', () => {
    const tile = (status: 'available' | 'subscribed', listPrice: string | null = '1.00') => ({
      status,
      listPrice,
    })
    expect(matchesStatus('sold', tile('subscribed'), false)).toBe(true)
    expect(matchesStatus('blocked', tile('available'), true)).toBe(true)
    expect(matchesStatus('available', tile('available'), true)).toBe(false)
    expect(matchesStatus('available', tile('available'), false)).toBe(true)
    expect(matchesStatus('no_price', tile('subscribed', null), false)).toBe(false)
    expect(matchesStatus('no_price', tile('available', null), false)).toBe(true)
    expect(matchesStatus('no_price', tile('available'), false)).toBe(false)
    expect(matchesStatus(undefined, tile('subscribed'), false)).toBe(true)
  })

  it('writes sizes, prices and the page line as the spec does', () => {
    expect(sqm('180.00')).toBe('180 m²')
    expect(sqm('142.50')).toBe('142.5 m²')
    expect(tilePrice('85000000.00')).toBe('₦85m')
    expect(tilePrice(null)).toBe('No price')
    // An imported sale's unit has no list price; its tile doesn't ask for one.
    expect(tilePrice(null, 'subscribed')).toBe('')
    expect(
      unitsLine('Victoria Gardens Phase 2', {
        total: 60,
        available: 16,
        reserved: 6,
        sold: 38,
        notReleased: 0,
        blocked: 0,
        noPrice: 0,
      }),
    ).toBe('Victoria Gardens Phase 2 · 60 units · 38 sold · 6 reserved · 16 available')
  })

  it('names the parcel only when the viewer can see it', () => {
    expect(blockedLine(caveat)).toBe(
      "Blocked · caveat on Plot 22. New sales are refused until it's cleared.",
    )
    expect(blockedLine({ ...caveat, parcelName: null })).toContain('on a parcel you can’t see')
  })
})

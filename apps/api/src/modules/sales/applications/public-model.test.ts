import { describe, expect, it } from 'vitest'
import { type InterestOption, listedUnits, MAX_LISTED_UNITS } from './public-model'

// Only the drawing of units is capped (plan §2): checks and the prefilled choice see every one.

const units: InterestOption[] = Array.from({ length: MAX_LISTED_UNITS + 50 }, (_, i) => ({
  value: `unit:${i}`,
  label: `Unit ${i}`,
  priceNgn: '1000000.00',
}))

describe('listedUnits', () => {
  it('draws the first 300', () => {
    const shown = listedUnits(units, '')
    expect(shown).toHaveLength(MAX_LISTED_UNITS)
    expect(shown.at(-1)?.value).toBe(`unit:${MAX_LISTED_UNITS - 1}`)
  })

  it('always draws the chosen unit, even past the cap, once', () => {
    const late = `unit:${MAX_LISTED_UNITS + 10}`
    const shown = listedUnits(units, late)
    expect(shown).toHaveLength(MAX_LISTED_UNITS + 1)
    expect(shown.at(-1)?.value).toBe(late)
    expect(listedUnits(units, 'unit:3')).toHaveLength(MAX_LISTED_UNITS)
    expect(listedUnits(units, 'type:abc')).toHaveLength(MAX_LISTED_UNITS)
    expect(listedUnits(units, 'unit:gone')).toHaveLength(MAX_LISTED_UNITS)
  })
})

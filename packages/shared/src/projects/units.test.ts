import { describe, expect, it } from 'vitest'
import { unitFor } from './units'

describe('unitFor', () => {
  it('makes plain words plural unless the quantity is exactly 1', () => {
    expect(unitFor('bag', '400.000')).toBe('bags')
    expect(unitFor('tonne', '12.5')).toBe('tonnes')
    expect(unitFor('bag', '1.000')).toBe('bag')
    expect(unitFor('bag', '0.000')).toBe('bags')
    expect(unitFor('length', '1')).toBe('length')
  })

  it('adds "es" after ch, sh, x and z, and leaves words ending in s', () => {
    expect(unitFor('box', '3')).toBe('boxes')
    expect(unitFor('inch', '3')).toBe('inches')
    expect(unitFor('pieces', '3')).toBe('pieces')
  })

  it('leaves abbreviations, symbols and mixed units as typed', () => {
    for (const unit of ['m³', 'm2', 'kg', 'nr', 'Nos', 'sqm', 'set', 'L.S.', 'trip/day']) {
      expect(unitFor(unit, '40')).toBe(unit)
    }
  })
})

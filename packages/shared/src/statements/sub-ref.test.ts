import { describe, expect, it } from 'vitest'
import { subNumberOf } from './sub-ref'

describe('subNumberOf', () => {
  it('reads SUB-0142, SUB0142, SUB 0142 and SUB/0142', () => {
    for (const n of ['TRF SUB-0142', 'SUB0142 ADA', 'pay sub 0142', 'NIP/SUB/0142/X']) {
      expect(subNumberOf(n)).toBe(142)
    }
  })

  it('names none when two different sales are named', () => {
    expect(subNumberOf('SUB-0142 AND SUB-0143')).toBeNull()
  })

  it('names one sale named twice', () => {
    expect(subNumberOf('SUB-0142 / SUB0142')).toBe(142)
  })

  it('ignores a word that only contains the letters', () => {
    expect(subNumberOf('SUBSCRIPTION 0142')).toBeNull()
    expect(subNumberOf('MSUB 12')).toBeNull()
    expect(subNumberOf('NO REFERENCE')).toBeNull()
  })
})

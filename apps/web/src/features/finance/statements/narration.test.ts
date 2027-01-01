import { describe, expect, it } from 'vitest'
import { nameFromNarration } from './narration'

describe('a payer name out of a bank narration', () => {
  it.each([
    ['NIP/ADEBAYO T/PAYMENT', 'ADEBAYO T'],
    ['TRF ADAEZE OKONK SUB-0142', 'ADAEZE OKONK'],
    ['TRF FRM K OBI/VG C11', 'K OBI VG'],
    ['SMS ALERT CHARGES', 'SMS ALERT CHARGES'],
    ['123456 FT270102', ''],
  ])('reads %s as %s', (narration, name) => {
    expect(nameFromNarration(narration)).toBe(name)
  })
})

import { describe, expect, it } from 'vitest'
import { defaultsForCode, nextFreeCode, subtypesOf, usedBy } from './code-defaults'

const taken = new Set(['6010', '6100', '6110', '6200'])

describe('Add account defaults', () => {
  it('takes the class and a usual type from the first digit', () => {
    expect(defaultsForCode('6150')).toEqual({ class: 'expense', subtype: 'operating_expense' })
    expect(defaultsForCode('2')).toEqual({ class: 'liability', subtype: 'accrual' })
    expect(defaultsForCode('9')).toBeNull()
    expect(defaultsForCode('')).toBeNull()
  })

  it('offers only types in the class', () => {
    expect(subtypesOf('equity')).toEqual(['equity_capital', 'retained_earnings', 'opening_equity'])
  })

  it('finds the next free code in tens from what was typed', () => {
    expect(nextFreeCode('61', taken)).toBe('6120')
    expect(nextFreeCode('6100', taken)).toBe('6120')
    expect(nextFreeCode('6150', taken)).toBe('6150')
    expect(nextFreeCode('6', taken)).toBe('6000')
  })

  it('suggests nothing outside 1 to 8 or once the range is full', () => {
    expect(nextFreeCode('9', taken)).toBeNull()
    expect(nextFreeCode('6a', taken)).toBeNull()
    expect(nextFreeCode('', taken)).toBeNull()
    const full = new Set(Array.from({ length: 100 }, (_, i) => String(8000 + i * 10)))
    expect(nextFreeCode('8', full)).toBeNull()
  })

  it('names who has a code', () => {
    const chart = [{ code: '6100', name: 'Marketing' }]
    expect(usedBy(' 6100 ', chart)).toBe('Marketing')
    expect(usedBy('6150', chart)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { cleanNumber } from './preview-cell'

describe('a preview cell’s value', () => {
  it('reads as people write numbers', () => {
    expect(cleanNumber('1000.00', true)).toBe('1,000')
    expect(cleanNumber('1234.5', true)).toBe('1,234.50')
    expect(cleanNumber('2.00')).toBe('2')
    expect(cleanNumber('2.50')).toBe('2.5')
    expect(cleanNumber('1575')).toBe('1,575')
  })

  it('leaves text that is not a plain number as typed', () => {
    expect(cleanNumber('1,15O,000')).toBe('1,15O,000')
    expect(cleanNumber('(500.00)', true)).toBe('(500.00)')
  })
})

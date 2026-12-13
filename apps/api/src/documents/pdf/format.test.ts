import { describe, expect, it } from 'vitest'
import { fxRateText } from './format'

describe('fxRateText', () => {
  it('groups the naira and drops trailing zeros, keeping every stored decimal', () => {
    expect(fxRateText('1960.000000')).toBe('1,960')
    expect(fxRateText('1960.125000')).toBe('1,960.125')
    expect(fxRateText('0.000650')).toBe('0.00065')
  })
})

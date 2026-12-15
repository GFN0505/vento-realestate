import type { SalesSettings } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { parseSettings, sameSettings, valuesFrom } from './sales-settings-values'

const settings: SalesSettings = {
  discountLimitPercent: '5.00',
  fxTolerancePercent: '7.50',
  holdHours: 72,
  holdLimit: 10,
  offerDays: 7,
  defaultFinishState: 'semi_finished',
  allocationThresholdPercent: 50,
  version: 2,
  can: { edit: true },
}

describe('Settings → Sales values', () => {
  it('shows percentages without trailing zeros, and whole numbers', () => {
    expect(valuesFrom(settings)).toEqual({
      discountLimitPercent: '5',
      fxTolerancePercent: '7.5',
      holdHours: '72',
      holdLimit: '10',
      offerDays: '7',
      defaultFinishState: 'semi_finished',
    })
  })

  it('sends every setting with the version it was loaded at', () => {
    const parsed = parseSettings(
      { ...valuesFrom(settings), holdLimit: ' 12 ', defaultFinishState: '' },
      2,
    )
    expect(parsed).toMatchObject({
      ok: true,
      input: { expectedVersion: 2, holdLimit: 12, defaultFinishState: null },
    })
  })

  it('says what is needed for each field', () => {
    const parsed = parseSettings(
      { ...valuesFrom(settings), holdHours: '1.5', holdLimit: '0', fxTolerancePercent: '101' },
      2,
    )
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems.holdHours).toBe('Enter whole hours')
    expect(parsed.problems.holdLimit).toBe('Enter 1 or more')
    expect(parsed.problems.fxTolerancePercent).toBe('Enter 100% or less')
  })

  it('ignores spaces when deciding whether anything changed', () => {
    expect(sameSettings(valuesFrom(settings), { ...valuesFrom(settings), offerDays: ' 7' })).toBe(
      true,
    )
  })
})

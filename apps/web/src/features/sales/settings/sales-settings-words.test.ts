import { describe, expect, it } from 'vitest'
import type { SettingsValues } from './sales-settings-values'
import { changedKeys, savedToast, typedWords } from './sales-settings-words'

const base: SettingsValues = {
  discountLimitPercent: '5',
  fxTolerancePercent: '5',
  holdHours: '72',
  holdLimit: '10',
  offerDays: '7',
  allocationThresholdPercent: '50',
  defaultFinishState: '',
}

describe('Settings → Sales words', () => {
  it('names the one setting that changed, with its unit', () => {
    expect(savedToast(base, { ...base, discountLimitPercent: '7.5' })).toBe(
      'Discount limit set to 7.5%',
    )
    expect(savedToast(base, { ...base, holdHours: '48' })).toBe('Reservation hold set to 48 hours')
    expect(savedToast(base, { ...base, allocationThresholdPercent: '60' })).toBe(
      'Allocation threshold set to 60%',
    )
    expect(savedToast(base, { ...base, defaultFinishState: 'semi_finished' })).toBe(
      'Default finish set to Semi finished',
    )
  })

  it('says the settings were saved when several changed', () => {
    expect(savedToast(base, { ...base, holdLimit: '12', offerDays: '10' })).toBe(
      'Sales settings saved',
    )
  })

  it('lists what someone typed against the latest', () => {
    const typed = { ...base, discountLimitPercent: '8', defaultFinishState: 'finished' as const }
    expect(typedWords(changedKeys(base, typed), typed)).toBe(
      'Discount limit 8%, Default finish Finished',
    )
  })
})

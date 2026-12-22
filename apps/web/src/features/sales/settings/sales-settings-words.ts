import { FINISH_STATE_LABELS } from '@vento/shared'
import { SETTINGS_FIELDS, type SettingsKey, type SettingsValues } from './sales-settings-values'

/*
 * What a save says (ux-writing: the object and its new value). One setting changed names it
 * ("Discount limit set to 7.5%"); several say "Sales settings saved". The same words list what
 * someone typed when another person saved first.
 */

type Key = SettingsKey | 'defaultFinishState'

const LABELS: Record<Key, string> = {
  discountLimitPercent: 'Discount limit',
  fxTolerancePercent: 'FX rate tolerance',
  holdHours: 'Reservation hold',
  holdLimit: 'Holds per agent',
  offerDays: 'Offer stands for',
  allocationThresholdPercent: 'Allocation threshold',
  defaultFinishState: 'Default finish',
}

/** "7.5%", "48 hours", "12", "10 days", "Semi finished". */
function valueWords(key: Key, values: SettingsValues): string {
  if (key === 'defaultFinishState') {
    const v = values.defaultFinishState
    return v === '' ? 'Not stated' : FINISH_STATE_LABELS[v]
  }
  const v = values[key].trim()
  if (
    key === 'discountLimitPercent' ||
    key === 'fxTolerancePercent' ||
    key === 'allocationThresholdPercent'
  )
    return `${v}%`
  if (key === 'holdHours') return `${v} hours`
  if (key === 'offerDays') return `${v} days`
  return v
}

/** The settings that differ, in the page's order. */
export function changedKeys(a: SettingsValues, b: SettingsValues): Key[] {
  const numbers: Key[] = SETTINGS_FIELDS.filter((k) => a[k].trim() !== b[k].trim())
  return a.defaultFinishState === b.defaultFinishState
    ? numbers
    : [...numbers, 'defaultFinishState']
}

/** "Discount limit 8%, Default finish Semi finished": what was typed, for the stale message. */
export const typedWords = (keys: readonly Key[], values: SettingsValues) =>
  keys.map((k) => `${LABELS[k]} ${valueWords(k, values)}`).join(', ')

/** "Discount limit set to 7.5%", or "Sales settings saved" when more than one changed. */
export function savedToast(before: SettingsValues, after: SettingsValues): string {
  const changed = changedKeys(before, after)
  const [only] = changed
  if (changed.length !== 1 || !only) return 'Sales settings saved'
  return `${LABELS[only]} set to ${valueWords(only, after)}`
}

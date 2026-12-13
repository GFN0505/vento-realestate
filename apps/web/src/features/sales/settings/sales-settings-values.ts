import { type SalesSettings, updateSalesSettingsInput } from '@vento/shared'
import { type Issues, problemsOf } from '../form-parts'

/*
 * Settings → Sales' values as typed: percentages without their "%", whole hours and days. The
 * shared schema checks them and says what's needed.
 */

export const SETTINGS_FIELDS = [
  'discountLimitPercent',
  'fxTolerancePercent',
  'holdHours',
  'holdLimit',
  'offerDays',
] as const
export type SettingsKey = (typeof SETTINGS_FIELDS)[number]
export type SettingsValues = Record<SettingsKey, string>

/** "5.00" → "5", "7.50" → "7.5". */
export const shownPercent = (percent: string) =>
  percent.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')

export function valuesFrom(s: SalesSettings): SettingsValues {
  return {
    discountLimitPercent: shownPercent(s.discountLimitPercent),
    fxTolerancePercent: shownPercent(s.fxTolerancePercent),
    holdHours: String(s.holdHours),
    holdLimit: String(s.holdLimit),
    offerDays: String(s.offerDays),
  }
}

const WHOLE = /^\s*\d{1,4}\s*$/
const whole = (v: string) => (WHOLE.test(v) ? Number(v) : Number.NaN)
const NUMBER_WORDS: Partial<Record<SettingsKey, string>> = {
  holdHours: 'Enter whole hours',
  holdLimit: 'Enter a whole number',
  offerDays: 'Enter whole days',
}

export function parseSettings(values: SettingsValues, version: number) {
  const input = {
    expectedVersion: version,
    discountLimitPercent: values.discountLimitPercent.trim(),
    fxTolerancePercent: values.fxTolerancePercent.trim(),
    holdHours: whole(values.holdHours),
    holdLimit: whole(values.holdLimit),
    offerDays: whole(values.offerDays),
  }
  const result = updateSalesSettingsInput.safeParse(input)
  if (result.success) return { ok: true as const, input }
  const problems = problemsOf(result.error as Issues)
  // A number field that isn't one: say what's needed, not the schema's type words.
  for (const [key, words] of Object.entries(NUMBER_WORDS)) {
    if (!WHOLE.test(values[key as SettingsKey])) problems[key] = words
  }
  return { ok: false as const, problems }
}

export const sameSettings = (a: SettingsValues, b: SettingsValues) =>
  SETTINGS_FIELDS.every((k) => a[k].trim() === b[k].trim())

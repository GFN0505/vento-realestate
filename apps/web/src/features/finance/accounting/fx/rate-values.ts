import {
  Decimal,
  FX_CURRENCIES,
  FX_RATE_SOURCES,
  type FxCurrency,
  type FxRateRow,
  type FxRateSource,
} from '@vento/shared'
import { readJson, writeJson } from '@vento/ui/lib/storage'
import type { AddPreset } from './use-fx-address'

/* The Add and Correct rate sheet's values: what it opens with, and what changed. */

export type RateValues = {
  currency: FxCurrency
  date: string
  /** As typed: digits and one point. */
  rate: string
  source: FxRateSource
  note: string
}

export const RATE_FORM_ID = 'fx-rate'
export const RATE_FIELDS = ['currency', 'date', 'rate', 'source', 'note'] as const

const MEMORY = 'vento.fx-rate.last'
type Memory = { currency: FxCurrency; source: FxRateSource }

const isMemory = (v: unknown): v is Memory =>
  typeof v === 'object' &&
  v !== null &&
  FX_CURRENCIES.includes((v as Memory).currency) &&
  FX_RATE_SOURCES.includes((v as Memory).source)

/** This device's last currency and source, so the next rate is one field away. */
export const rememberRate = (v: Pick<RateValues, 'currency' | 'source'>) =>
  writeJson(MEMORY, { currency: v.currency, source: v.source })

/** A stored rate as the field shows it: "1975.000000" → "1975", "1397.250000" → "1397.25". */
export const typedRate = (rate: string) => new Decimal(rate).toFixed()

export function startValues(
  row: FxRateRow | null,
  preset: AddPreset | undefined,
  today: string,
): RateValues {
  if (row) {
    return {
      currency: row.currency,
      date: row.date,
      rate: typedRate(row.rate),
      source: row.source,
      note: row.note ?? '',
    }
  }
  const last = readJson(MEMORY, isMemory)
  return {
    currency: preset?.currency ?? last?.currency ?? 'GBP',
    date: preset?.date && preset.date <= today ? preset.date : today,
    rate: '',
    source: preset?.source ?? last?.source ?? 'cbn_official',
    note: '',
  }
}

const sameRate = (a: string, b: string) => {
  try {
    return new Decimal(a || '0').eq(b || '0')
  } catch {
    return false
  }
}

/** Whether anything was typed or changed that closing would lose. */
export function rateDirty(v: RateValues, start: RateValues): boolean {
  return (
    (start.rate === '' ? v.rate.trim() !== '' : !sameRate(v.rate, start.rate)) ||
    v.note.trim() !== start.note.trim() ||
    v.currency !== start.currency ||
    v.date !== start.date ||
    v.source !== start.source
  )
}

/** Only digits and one point, as a rate field takes them (paste "1,975.50" → "1975.50"). */
export function cleanRate(text: string): string {
  const digits = text.replace(/[^\d.]/g, '')
  const point = digits.indexOf('.')
  return point < 0
    ? digits
    : `${digits.slice(0, point + 1)}${digits.slice(point + 1).replace(/\./g, '')}`
}

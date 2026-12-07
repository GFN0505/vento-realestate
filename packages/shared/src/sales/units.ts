import { MAX_UNITS_PER_RUN, UNIT_NUMBER_PATTERN } from './catalog'

// Unit numbers and the bulk-create ranges (plan §4, question 6). Pure string work: the add-units
// sheet previews with it before the server checks the same rules.

/** What people type: trimmed and upper-case, so "a-01 " and "A-01" are one number. */
export function normaliseUnitNumber(value: string): string {
  return value.trim().toUpperCase()
}

/** The key two numbers clash on: unique per project ignoring case (the index is on lower()). */
export function unitNumberKey(value: string): string {
  return value.trim().toLowerCase()
}

export function isUnitNumber(value: string): boolean {
  return UNIT_NUMBER_PATTERN.test(value)
}

export type UnitRange =
  | { ok: true; numbers: string[] }
  | { ok: false; reason: 'range_invalid' | 'too_many_units' }

const TRAILING_DIGITS = /^(.*?)(\d+)$/

/**
 * "A-01" to "A-20" → A-01 … A-20. From and To share everything before their last run of digits
 * (any case), and numbers keep From's digit width ("01" to "10" → 01 … 10; "1" to "10" → 1 … 10).
 * Without To it's one unit. Over 500 is refused before anything is listed.
 */
export function expandUnitRange(from: string, to?: string | null): UnitRange {
  const first = normaliseUnitNumber(from)
  if (!isUnitNumber(first)) return { ok: false, reason: 'range_invalid' }
  const last = to == null || to.trim() === '' ? null : normaliseUnitNumber(to)
  if (last === null || last === first) return { ok: true, numbers: [first] }
  const a = TRAILING_DIGITS.exec(first)
  const b = TRAILING_DIGITS.exec(last)
  if (!a || !b || a[1] !== b[1] || !isUnitNumber(last))
    return { ok: false, reason: 'range_invalid' }
  const prefix = a[1] ?? ''
  const digits = a[2] ?? ''
  const start = Number(digits)
  const end = Number(b[2])
  if (end < start) return { ok: false, reason: 'range_invalid' }
  if (end - start + 1 > MAX_UNITS_PER_RUN) return { ok: false, reason: 'too_many_units' }
  const numbers: string[] = []
  for (let n = start; n <= end; n++) {
    const number = `${prefix}${String(n).padStart(digits.length, '0')}`
    if (!isUnitNumber(number)) return { ok: false, reason: 'range_invalid' }
    numbers.push(number)
  }
  return { ok: true, numbers }
}

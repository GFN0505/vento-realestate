import {
  type AuditFieldChange,
  type Currency,
  countryName,
  dueDateText,
  moneyText,
  OTHER_DETAILS_CHANGED,
} from '@vento/shared'

// The activity's before → after lines, tidied for reading (UI review): a country code becomes
// its name, a time zone its city, a stored date "25 Nov 2026" and a stored amount its money
// ("₦72,000,000.00", ux-writing rule 5), and a run of fields merely added or changed (KYC saves
// record markers, never values) becomes one line. A line with nothing on either side (the
// audit's bare "Other details changed") is left out: the event's own words say what happened.

const MARKERS = ['Added', 'Changed', 'Removed'] as const

const DATE = /^\d{4}-\d{2}-\d{2}$/
const AMOUNT = /^-?\d+\.\d{2}$/
/** Labels whose two-place numbers are money (a size, a quantity or a rate isn't). */
const MONEY = /price|total|amount|cost|budget|balance|instalment|deposit|regular|monthly|fee/i
/**
 * Money that is naira whatever the record's currency: a unit's list price comes from the
 * project's price list, which is always in naira, even on a sale in pounds.
 */
const NAIRA_ONLY = /^list price$/i

function readable(label: string, value: string | null, currency: Currency): string | null {
  if (value === null) return null
  if (DATE.test(value)) return dueDateText(value)
  if (AMOUNT.test(value) && MONEY.test(label) && !label.includes('%'))
    return moneyText(value, NAIRA_ONLY.test(label) ? 'NGN' : currency)
  if (/country/i.test(label) && /^[A-Z]{2}$/.test(value)) return countryName(value)
  if (/time zone/i.test(label) && value.includes('/')) {
    return (value.split('/').at(-1) ?? value).replace(/_/g, ' ')
  }
  return value
}

const isMarker = (c: AuditFieldChange) =>
  c.before === null && (MARKERS as readonly (string | null)[]).includes(c.after)

/**
 * "Country of residence: NG" → "Nigeria", "Time zone: Africa/Lagos" → "Lagos", and "PEP answer:
 * Added", "ID scan: Added", … → "Added: PEP answer, ID scan, …" (in their first place).
 */
export function tidyChanges(
  all: readonly AuditFieldChange[],
  /** The record's currency for stored amounts: a sale's own, else naira. */
  currency: Currency = 'NGN',
): AuditFieldChange[] {
  const out: AuditFieldChange[] = []
  const merged = new Map<string, AuditFieldChange>()
  const changes = all.filter(
    (c) => !(c.label === OTHER_DETAILS_CHANGED && c.before === null && c.after === null),
  )
  for (const c of changes) {
    if (isMarker(c) && changes.filter((x) => isMarker(x) && x.after === c.after).length > 1) {
      const key = c.after ?? ''
      const line = merged.get(key)
      if (line) line.after = `${line.after}, ${c.label}`
      else {
        const first = { label: key, before: null, after: c.label }
        merged.set(key, first)
        out.push(first)
      }
      continue
    }
    out.push({
      label: c.label,
      before: readable(c.label, c.before, currency),
      after: readable(c.label, c.after, currency),
    })
  }
  return out
}

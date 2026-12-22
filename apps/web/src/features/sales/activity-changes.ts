import { type AuditFieldChange, countryName } from '@vento/shared'

// The activity's before → after lines, tidied for reading (UI review): a country code becomes
// its name, a time zone its city, and a run of fields merely added or changed (KYC saves record
// markers, never values) becomes one line.

const MARKERS = ['Added', 'Changed', 'Removed'] as const

function readable(label: string, value: string | null): string | null {
  if (value === null) return null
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
export function tidyChanges(changes: readonly AuditFieldChange[]): AuditFieldChange[] {
  const out: AuditFieldChange[] = []
  const merged = new Map<string, AuditFieldChange>()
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
      before: readable(c.label, c.before),
      after: readable(c.label, c.after),
    })
  }
  return out
}

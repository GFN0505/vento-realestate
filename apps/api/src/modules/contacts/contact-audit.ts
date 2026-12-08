// What a contact's change writes to the audit trail (decision 0036; NDPA), for every role module
// (vendors and buyers). The trail is kept for ever and read by everyone with the audit log, so
// personal details are recorded as changed, never with their values.

/**
 * Personal contact details: the audit records "Added", "Changed" or "Removed", never the value.
 * Name, RC number, kind, roles, country, city and the rest are business facts kept as values.
 */
export const PERSONAL_KEYS: ReadonlySet<string> = new Set(['phone', 'email', 'address', 'tin'])

/** Roles and trades are sets: the order they were picked in isn't a change. */
const same = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b)
    ? [...a].sort().join('\u0000') === [...b].sort().join('\u0000')
    : a === b

/** "Added", "Changed" or "Removed": what the audit log shows for a personal detail. */
export function personalMarker(was: unknown, now: unknown): string {
  if (was === null || was === undefined) return 'Added'
  return now === null || now === undefined ? 'Removed' : 'Changed'
}

/**
 * Only the fields that changed, before and after. Personal details (PERSONAL_KEYS, or the set
 * given) appear with no before and a marker after, so their values never reach the audit trail.
 */
export function changedFields<T extends object>(
  before: T,
  after: T,
  personal: ReadonlySet<string> = PERSONAL_KEYS,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b = before as Record<string, unknown>
  const a = after as Record<string, unknown>
  const keys = Object.keys(a).filter((k) => !same(b[k], a[k]))
  return {
    before: Object.fromEntries(keys.map((k) => [k, personal.has(k) ? null : b[k]])),
    after: Object.fromEntries(
      keys.map((k) => [k, personal.has(k) ? personalMarker(b[k], a[k]) : a[k]]),
    ),
  }
}

/** A new record's audit `after`: every field it was given, personal details as "Added". */
export function createdFields<T extends object>(
  fields: T,
  personal: ReadonlySet<string> = PERSONAL_KEYS,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => [k, personal.has(k) ? 'Added' : v]),
  )
}

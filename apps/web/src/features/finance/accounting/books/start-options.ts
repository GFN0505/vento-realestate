import { dueDateText, monthEndBefore } from '@vento/shared'

/** Five years of month-ends: old books usually close within a year or two of go-live. */
export const START_MONTHS = 60

/**
 * The start date's choices: month-ends before today (Lagos), newest first, with the suggestion and
 * the saved date kept even when older than the window (owner Q3: a month-end before today).
 */
export function startOptions(
  today: string,
  keep: readonly (string | null)[] = [],
): { value: string; label: string }[] {
  const days = new Set<string>()
  let day = monthEndBefore(today)
  for (let i = 0; i < START_MONTHS; i += 1) {
    days.add(day)
    day = monthEndBefore(day)
  }
  for (const k of keep) if (k) days.add(k)
  return [...days]
    .sort((a, b) => (a < b ? 1 : -1))
    .map((value) => ({ value, label: dueDateText(value) }))
}

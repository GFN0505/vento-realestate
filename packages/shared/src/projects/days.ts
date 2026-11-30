// Calendar days "YYYY-MM-DD" in Lagos, with no dependencies: the progress rules and the site
// diary's phone chunks (which mustn't pull in Decimal) share them.

const DAY_MS = 86_400_000

const lagosDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Today in Lagos, "2026-11-30", whatever the device's or server's zone. */
export function lagosTodayIso(now: Date = new Date()): string {
  return lagosDay.format(now)
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

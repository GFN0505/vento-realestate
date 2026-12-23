// Due dates as ISO calendar days ("2027-01-31"), no time and no zone (CLAUDE.md non-negotiable
// 9). Integer arithmetic on the parts, so a device's clock or zone can't move a date.

function parts(isoDay: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay)
  if (!m) throw new RangeError(`Not a calendar day: ${isoDay}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    return leap ? 29 : 28
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

const pad = (n: number, width: number) => String(n).padStart(width, '0')

/**
 * `first` moved `months` months on, keeping its day; a day the month lacks becomes the month's
 * last day. Always counted from the first date, so 31 Jan → 28 Feb → 31 Mar → 30 Apr never
 * drifts to the 28th (spec, *The schedule*).
 */
export function addMonthsKeepDay(first: string, months: number): string {
  if (!Number.isInteger(months)) throw new RangeError('Months must be whole')
  const [year, month, day] = parts(first)
  const index = year * 12 + (month - 1) + months
  const y = Math.floor(index / 12)
  const m = (index % 12) + 1
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(Math.min(day, daysInMonth(y, m)), 2)}`
}

/** A real calendar day ("2027-02-30" is not). */
export function isCalendarDay(isoDay: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo)
}

/**
 * The first date strictly after `after` that falls on `anchor`'s day, counted from `anchor` (so a
 * plan on the 31st lands on 28 Feb, then 31 Mar): Tunde's plan day 1, after 20 Dec 2026 → 1 Jan
 * 2027. `anchor` may be before or after `after`.
 */
export function firstOnPlanDayAfter(anchor: string, after: string): string {
  const [ay, am] = parts(anchor)
  const [y, m] = parts(after)
  // One month before `after`'s month is never after it; at most two steps on from there.
  let k = y * 12 + m - (ay * 12 + am) - 1
  while (addMonthsKeepDay(anchor, k) <= after) k++
  return addMonthsKeepDay(anchor, k)
}

/**
 * A Lagos month as an inclusive range of calendar days, counted from `today` (a Lagos day):
 * `offset` 0 is this month from its first day **to today** (Receipts' month line, so the
 * overview's Collected tile and the page it opens agree); −1 is the whole previous month, −2 the
 * one before, and so on.
 */
export function lagosMonthOf(today: string, offset: number): { from: string; to: string } {
  if (!Number.isInteger(offset) || offset > 0) {
    throw new RangeError('Offset must be 0 (this month) or a whole number of months back')
  }
  const [year, month] = parts(today)
  const from = addMonthsKeepDay(`${pad(year, 4)}-${pad(month, 2)}-01`, offset)
  if (offset === 0) return { from, to: today }
  const [y, m] = parts(from)
  return { from, to: `${from.slice(0, 8)}${pad(daysInMonth(y, m), 2)}` }
}

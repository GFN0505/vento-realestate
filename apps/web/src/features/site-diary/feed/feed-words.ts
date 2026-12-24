import {
  addDays,
  DIARY_DELAY_REASON_LABELS,
  type DiaryDelayReason,
  type DiaryRow,
  SITE_WIDE_AREA,
  timeLostText,
} from '@vento/shared'
import { formatDate, formatDayMonth, lagosDay } from '@vento/ui/lib/format'
import { clockTime } from '../chip/queue-words'

/*
 * The feed's words (spec UI copy, Diary feed): "07:42 · Halima Yusuf · Block C", "42 workers",
 * "Delay: materials · full day", "Saved offline · synced 18:02", "Logged on 2 Dec for 30 Nov".
 */

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' })

/** A day's heading: "Today", "Yesterday", "Fri 28 Nov" (the year only when it isn't this one). */
export function dayHeading(day: string, today: string): string {
  if (day === today) return 'Today'
  if (day === addDays(today, -1)) return 'Yesterday'
  const weekday = WEEKDAY.format(new Date(`${day}T12:00:00Z`))
  const date = day.slice(0, 4) === today.slice(0, 4) ? formatDayMonth(day) : formatDate(day)
  return `${weekday} ${date}`
}

export type DayGroup<T> = { day: string; rows: T[] }

/** Rows in the server's order (newest day first), grouped by the day they're for. */
export function groupByDay<T extends { entryOn: string }>(rows: readonly T[]): DayGroup<T>[] {
  const groups: DayGroup<T>[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last && last.day === row.entryOn) last.rows.push(row)
    else groups.push({ day: row.entryOn, rows: [row] })
  }
  return groups
}

export const areaName = (area: { name: string } | null) => area?.name ?? SITE_WIDE_AREA

type Byline = Pick<DiaryRow, 'savedOnDeviceAt' | 'author' | 'area'>

/** "07:42 · Halima Yusuf · Block C": when it was written on the phone, who, and where. */
export function entryByline(row: Byline): string {
  return `${clockTime(row.savedOnDeviceAt)} · ${row.author.name} · ${areaName(row.area)}`
}

export function workersText(n: number): string {
  return n === 1 ? '1 worker' : `${n.toLocaleString('en-NG')} workers`
}

/** "Delay: materials · full day". */
export function delayText(delay: { reason: DiaryDelayReason; minutesLost: number }): string {
  return `Delay: ${DIARY_DELAY_REASON_LABELS[delay.reason].toLowerCase()} · ${timeLostText(delay.minutesLost)}`
}

const dayOf = (iso: string) => lagosDay.format(new Date(iso))

/** "Saved offline · synced 18:02" (or "synced 2 Dec, 18:02" on a later day); null when not queued. */
export function syncText(row: Pick<DiaryRow, 'queued' | 'savedOnDeviceAt' | 'receivedAt'>) {
  if (!row.queued) return null
  const later = dayOf(row.receivedAt) !== dayOf(row.savedOnDeviceAt)
  const at = clockTime(row.receivedAt)
  return `Saved offline · synced ${later ? `${formatDayMonth(row.receivedAt)}, ${at}` : at}`
}

/** "Logged on 2 Dec for 30 Nov" when the entry is for an earlier day than it was written. */
export function loggedForText(row: Pick<DiaryRow, 'entryOn' | 'savedOnDeviceAt'>) {
  const saved = dayOf(row.savedOnDeviceAt)
  if (saved === row.entryOn) return null
  return `Logged on ${formatDayMonth(saved)} for ${formatDayMonth(row.entryOn)}`
}

/** "30 Nov 2026, 07:42": a full time for the entry's facts. */
export const dateTimeText = (iso: string) => `${formatDate(iso)}, ${clockTime(iso)}`

/** A photo's words for screen readers and the hidden-photo note. */
export function photoAlt(
  row: Pick<DiaryRow, 'area' | 'entryOn'>,
  index: number,
  count: number,
): string {
  return `Site photo ${index + 1} of ${count}, ${areaName(row.area)}, ${formatDate(row.entryOn)}`
}

/** The Site diary page's line under its title: "128 entries", "3 entries with delays". */
export function feedSummary(total: number, filter: 'all' | 'delays' | 'issues' | 'mine'): string {
  const n = total === 1 ? '1 entry' : `${total.toLocaleString('en-NG')} entries`
  if (filter === 'delays') return `${n} with delays`
  if (filter === 'issues') return `${n} with issues`
  if (filter === 'mine') return `${n} by you`
  return n
}

export const DIARY_FILTER_CHIPS = [
  { value: 'all', label: 'All' },
  { value: 'delays', label: 'Delays' },
  { value: 'issues', label: 'Issues' },
  { value: 'mine', label: 'Mine' },
] as const

export const DIARY_COPY = {
  title: 'Site diary',
  add: 'Add diary entry',
  empty: 'No diary entries yet. Add the first one from site.',
  emptyProject: 'No diary entries on this project yet. Add the first one from site.',
  emptyReader: 'No diary entries yet. Entries from site show here as they arrive.',
  filtered: 'No entries match this filter.',
  emptyMine: "You haven't written an entry here yet.",
  showAll: 'Show all entries',
  loadError: "The site diary couldn't load. Check your connection and try again.",
  entryLoadError: "This entry couldn't load. Check your connection and try again.",
  entryGone: "This entry isn't available. It may be in a project you can't see.",
  archived: 'Site diary entry archived',
  restored: 'Site diary entry restored',
  photoHidden: 'Photo hidden',
  photoRestored: 'Photo restored',
  saved: 'Entry updated',
  editWindow: 'This entry is over a day old. Add a new entry to correct it.',
  clockNote:
    'The phone’s clock was off, so the save time shown is when it reached Vento Real Estate.',
} as const

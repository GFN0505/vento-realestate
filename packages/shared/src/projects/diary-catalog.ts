import { addDays, lagosTodayIso } from './days'

// Projects & site, slice 2 (plan §2): the site diary's fixed lists, product settings and pure
// rules, shared by the forms, the outbox, the server and the tests. No zod here, so the light
// diary chunks can import it.

/** Why work stopped (spec question 12). */
export const DIARY_DELAY_REASONS = [
  'weather',
  'materials',
  'labour',
  'power',
  'funding',
  'approvals',
  'other',
] as const
export type DiaryDelayReason = (typeof DIARY_DELAY_REASONS)[number]

export const DIARY_DELAY_REASON_LABELS: Record<DiaryDelayReason, string> = {
  weather: 'Weather',
  materials: 'Materials',
  labour: 'Labour',
  power: 'Power',
  funding: 'Funding',
  approvals: 'Approvals',
  other: 'Other',
}

/** Time lost is stored in minutes, 30 to 1,440, in steps of 30 (hours typed in halves). */
export const MIN_MINUTES_LOST = 30
export const MAX_MINUTES_LOST = 1440
export const MINUTES_LOST_STEP = 30

/** The chips under *Time lost* (plan question 8: half day 4 h, full day 8 h). */
export const TIME_LOST_CHIPS = [
  { key: 'one_hour', label: '1 h', minutes: 60 },
  { key: 'two_hours', label: '2 h', minutes: 120 },
  { key: 'half_day', label: 'Half day', minutes: 240 },
  { key: 'full_day', label: 'Full day', minutes: 480 },
] as const

/** Typed hours ("3.5") to minutes, or null when they aren't a half-hour step from 0.5 to 24. */
export function hoursToMinutes(hours: number): number | null {
  if (!Number.isFinite(hours)) return null
  const minutes = Math.round(hours * 60)
  if (Math.abs(minutes - hours * 60) > 1e-6) return null
  return isValidMinutesLost(minutes) ? minutes : null
}

export function isValidMinutesLost(minutes: number): boolean {
  return (
    Number.isInteger(minutes) &&
    minutes >= MIN_MINUTES_LOST &&
    minutes <= MAX_MINUTES_LOST &&
    minutes % MINUTES_LOST_STEP === 0
  )
}

/** "full day", "half day", "2 h", "3.5 h": the feed's "Delay: materials · full day". */
export function timeLostText(minutes: number): string {
  const chip = TIME_LOST_CHIPS.find((c) => c.minutes === minutes)
  if (chip && chip.minutes >= 240) return chip.label.toLowerCase()
  const hours = minutes / 60
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`
}

/**
 * The fixed phrase catalog (plan question 7): product content, not statutory values. The spec's
 * four come first; the server orders them by the organization's use.
 */
export const DIARY_PHRASES = {
  concrete_pour: 'Concrete pour',
  blockwork: 'Blockwork',
  materials_delivered: 'Materials delivered',
  inspection_passed: 'Inspection passed',
  formwork: 'Formwork',
  rebar_fixing: 'Rebar fixing',
  plastering: 'Plastering',
  roofing_works: 'Roofing works',
  excavation: 'Excavation',
  site_cleared: 'Site cleared',
  rain_stopped_work: 'Rain stopped work',
  diesel_delivered: 'Diesel delivered',
} as const
export type DiaryPhraseKey = keyof typeof DIARY_PHRASES
export const DIARY_PHRASE_KEYS = Object.keys(DIARY_PHRASES) as [DiaryPhraseKey, ...DiaryPhraseKey[]]

/** The author edits or archives an entry for this long after it reaches Vento. */
export const DIARY_EDIT_HOURS = 24
/** An entry is for the day it was saved on the phone or up to this many days before. */
export const DIARY_BACK_DAYS = 7
export const MAX_DIARY_PHOTOS = 10
export const MAX_DIARY_WORKERS = 2000
/**
 * How far the phone's clock may be from the server's: further ahead (any save), or further
 * behind for a save that didn't wait in the outbox, and the save time is the arrival.
 */
export const DEVICE_CLOCK_SKEW_MINUTES = 10
/** The longest an entry may wait on the phone; older is refused, so it can't be backdated. */
export const DIARY_MAX_WAIT_DAYS = 30
/** A wait longer than this is written into the audit event (`waitedHours`). */
export const DIARY_LONG_WAIT_HOURS = 24
/** Locations are kept to 4 decimal places (about 11 m): enough for a site, not a person. */
export const LOCATION_DECIMALS = 4

export const ISSUE_TYPES = ['safety', 'quality', 'other'] as const
export type IssueType = (typeof ISSUE_TYPES)[number]
export const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  safety: 'Safety',
  quality: 'Quality',
  other: 'Other',
}

export const ISSUE_STATUSES = ['open', 'resolved'] as const
export type IssueStatus = (typeof ISSUE_STATUSES)[number]

/** Where a photo's time came from: the camera's own record, or the phone when it was added. */
export const PHOTO_TIME_SOURCES = ['photo', 'device'] as const
export type PhotoTimeSource = (typeof PHOTO_TIME_SOURCES)[number]
/** Where a photo's location came from; `none` is saved, never refused ("No location"). */
export const PHOTO_LOCATION_SOURCES = ['photo', 'device', 'none'] as const
export type PhotoLocationSource = (typeof PHOTO_LOCATION_SOURCES)[number]

/** Work done and an issue's description: the lengths the schema and the phone's form check. */
export const DIARY_WORK_DONE_MAX = 2000
export const DIARY_NOTE_MAX = 300
export const ISSUE_DESCRIPTION_MAX = 500

/**
 * The entry's words, shared by the schema and the quick-entry form, which checks them on the
 * phone without zod (the form's chunk is precached and must stay small, plan §8).
 */
export const DIARY_MESSAGES = {
  workDone: 'Say what was done today',
  workDoneLong: 'Use 2,000 characters or fewer',
  workersNumber: 'Enter the number of workers',
  workersWhole: 'Enter a whole number of workers',
  workersMin: 'Enter 0 or more workers',
  workersMax: 'Enter 2,000 workers or fewer',
  timeLost: 'Pick the time lost, up to 24 hours in half hours',
  noteLong: 'Use 300 characters or fewer',
  issue: 'Say what’s wrong, e.g. scaffold missing toe boards',
  issueLong: 'Use 500 characters or fewer',
} as const

export const ENTRY_DATE_MESSAGE = 'Pick today or a day in the last week.'
export const DELAY_NOTE_MESSAGE = 'Say what caused the delay.'
export const TOO_MANY_PHOTOS_MESSAGE = `Add up to ${MAX_DIARY_PHOTOS} photos to one entry.`
export const EDIT_WINDOW_MESSAGE = 'This entry is over a day old. Add a new entry to correct it.'
export const WAITED_TOO_LONG_MESSAGE = `This entry waited on the phone for over ${DIARY_MAX_WAIT_DAYS} days. Add it again with today's date.`

/**
 * The phone's save time as the server keeps it (plan §2). A clock more than 10 minutes ahead of
 * the arrival is clamped to the arrival and flagged; so is one more than 10 minutes behind on a
 * save that says it didn't wait in the outbox (only a queued entry can be older than its
 * arrival). Within the skew ahead it is kept as the arrival, so saved ≤ received always holds.
 */
export function clampDeviceClock(
  savedOnDeviceAt: Date,
  receivedAt: Date,
  queued: boolean,
): { savedOnDeviceAt: Date; adjusted: boolean } {
  const skew = DEVICE_CLOCK_SKEW_MINUTES * 60_000
  const saved = savedOnDeviceAt.getTime()
  const received = receivedAt.getTime()
  if (saved > received + skew) return { savedOnDeviceAt: receivedAt, adjusted: true }
  if (saved > received) return { savedOnDeviceAt: receivedAt, adjusted: false }
  if (!queued && received - saved > skew) return { savedOnDeviceAt: receivedAt, adjusted: true }
  return { savedOnDeviceAt, adjusted: false }
}

/** How long the entry waited on the phone, in milliseconds (0 when the clock ran ahead). */
export function phoneWaitMs(savedOnDeviceAt: Date, receivedAt: Date): number {
  return Math.max(0, receivedAt.getTime() - savedOnDeviceAt.getTime())
}

/** Over 30 days on the phone: refused (the 7-day window would otherwise reach back further). */
export function waitedTooLong(savedOnDeviceAt: Date, receivedAt: Date): boolean {
  return phoneWaitMs(savedOnDeviceAt, receivedAt) > DIARY_MAX_WAIT_DAYS * 86_400_000
}

/** Whole hours waited, for the audit, only when over 24 hours; otherwise null. */
export function longWaitHours(savedOnDeviceAt: Date, receivedAt: Date): number | null {
  const ms = phoneWaitMs(savedOnDeviceAt, receivedAt)
  return ms > DIARY_LONG_WAIT_HOURS * 3_600_000 ? Math.floor(ms / 3_600_000) : null
}

/** A coordinate as stored: 4 decimal places (about 11 m), as numeric text. */
export function roundCoordinate(value: number): string {
  return value.toFixed(LOCATION_DECIMALS)
}

/** The days an entry saved at this instant may be for: the Lagos day and the 7 before it. */
export function entryDateWindow(savedOnDeviceAt: Date): { from: string; to: string } {
  const to = lagosTodayIso(savedOnDeviceAt)
  return { from: addDays(to, -DIARY_BACK_DAYS), to }
}

export function isEntryDateAllowed(entryOn: string, savedOnDeviceAt: Date): boolean {
  const { from, to } = entryDateWindow(savedOnDeviceAt)
  return entryOn >= from && entryOn <= to
}

/** When the author's edit window closes. */
export function editableUntil(receivedAt: Date): Date {
  return new Date(receivedAt.getTime() + DIARY_EDIT_HOURS * 3_600_000)
}

export type WorkersEntry = {
  areaId: string | null
  workers: number
  /** When it was saved on the phone (the count it holds was made then). */
  savedAt: string | Date
  id: string
}

const instant = (v: string | Date): number => (v instanceof Date ? v.getTime() : Date.parse(v))

/**
 * Workers on site for one project on one day: the sum, over areas, of each area's latest entry
 * that day (Site-wide, a null area, counts as one area). Latest by when it was saved on the
 * phone, so a morning entry that synced at night doesn't replace the afternoon count.
 */
export function workersToday(entries: readonly WorkersEntry[]): number {
  const latest = new Map<string | null, WorkersEntry>()
  for (const e of entries) {
    const held = latest.get(e.areaId)
    const later =
      !held ||
      instant(e.savedAt) > instant(held.savedAt) ||
      (instant(e.savedAt) === instant(held.savedAt) && e.id > held.id)
    if (later) latest.set(e.areaId, e)
  }
  let total = 0
  for (const e of latest.values()) total += e.workers
  return total
}

/** Monday of the Lagos week holding `day` (the "delays this week" window). */
export function weekStartOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return addDays(day, -((weekday + 6) % 7))
}

/** Sundays are a day off on most sites: no "No diary yesterday" for them (plan question 12). */
export function isSunday(day: string): boolean {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 0
}

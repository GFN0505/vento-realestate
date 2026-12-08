import { countryName } from '@vento/shared'

// "13:04 in Manchester": a buyer abroad's time now, so nobody calls them at 3 a.m. (Sales slice 2
// plan §2). Worked out on this device from the zone the API returns; never for a buyer at home.

/** Country names read with "the": "13:04 in the United Kingdom". */
const WITH_THE = new Set(['GB', 'US', 'AE', 'NL', 'PH', 'GM', 'BS', 'CF', 'DO', 'MV', 'SC'])

export function countryWithArticle(code: string): string {
  const name = countryName(code)
  return WITH_THE.has(code) ? `the ${name}` : name
}

type Where = {
  timeZone: string | null
  city: string | null
  country: string | null
  segment: string | null
}

/** "13:04", the 24-hour clock in `timeZone`; null for a zone this browser doesn't know. */
export function clockIn(timeZone: string, now: Date): string | null {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    }).format(now)
  } catch {
    return null
  }
}

/** "13:04 in Manchester", or "13:04 in the United Kingdom" without a city; null at home. */
export function localTimeLine(w: Where, now: Date = new Date()): string | null {
  if (!w.timeZone || !w.segment || w.segment === 'local') return null
  const clock = clockIn(w.timeZone, now)
  if (!clock) return null
  const place = w.city ?? (w.country ? countryWithArticle(w.country) : null)
  return place ? `${clock} in ${place}` : clock
}

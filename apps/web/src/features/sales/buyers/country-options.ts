import { COUNTRIES, countryName } from '@vento/shared'

/** Where most of a Nigerian developer's buyers live: first in every country list. */
export const COMMON_COUNTRIES = ['NG', 'GB', 'US', 'CA', 'AE'] as const

export type CountryOption = { code: string; dial: string; name: string }

type Options = { common: CountryOption[]; rest: CountryOption[]; all: Map<string, CountryOption> }

let cache: Options | null = null

/** The listed countries with their names from this browser, common ones first, then A to Z. */
export function countryOptions(): Options {
  if (cache) return cache
  const all = COUNTRIES.map((c) => ({ code: c.code, dial: c.dial, name: countryName(c.code) }))
  const common = COMMON_COUNTRIES.flatMap((code) => all.filter((c) => c.code === code))
  const rest = all
    .filter((c) => !(COMMON_COUNTRIES as readonly string[]).includes(c.code))
    .sort((a, b) => a.name.localeCompare(b.name))
  cache = { common, rest, all: new Map(all.map((c) => [c.code, c])) }
  return cache
}

/** "New York · GMT-5": a zone's city and its offset today, for the time zone picker. */
export function zoneLabel(zone: string, now: Date = new Date()): string {
  const city = (zone.split('/').at(-1) ?? zone).replace(/_/g, ' ')
  try {
    const offset = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(now)
      .find((p) => p.type === 'timeZoneName')?.value
    return offset ? `${city} · ${offset}` : city
  } catch {
    return city
  }
}

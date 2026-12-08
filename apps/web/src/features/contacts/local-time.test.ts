import { describe, expect, it } from 'vitest'
import { clockIn, countryWithArticle, localTimeLine } from './local-time'

// 12:04 UTC on 8 Dec 2026: 12:04 in London (no summer time), 07:04 in New York.
const NOON = new Date('2026-12-08T12:04:00Z')

describe('localTimeLine', () => {
  it('names the city when there is one', () => {
    expect(
      localTimeLine(
        { timeZone: 'Europe/London', city: 'Manchester', country: 'GB', segment: 'diaspora_uk' },
        NOON,
      ),
    ).toBe('12:04 in Manchester')
  })

  it('names the country, with "the" where it reads so, without a city', () => {
    expect(
      localTimeLine(
        { timeZone: 'Europe/London', city: null, country: 'GB', segment: 'diaspora_uk' },
        NOON,
      ),
    ).toBe('12:04 in the United Kingdom')
    expect(
      localTimeLine(
        { timeZone: 'Asia/Dubai', city: null, country: 'AE', segment: 'diaspora_uae' },
        NOON,
      ),
    ).toBe('16:04 in the United Arab Emirates')
    expect(
      localTimeLine(
        { timeZone: 'Europe/Berlin', city: null, country: 'DE', segment: 'other' },
        NOON,
      ),
    ).toBe('13:04 in Germany')
  })

  it('uses the zone chosen for a country with several', () => {
    expect(
      localTimeLine(
        { timeZone: 'America/New_York', city: 'Houston', country: 'US', segment: 'diaspora_us' },
        NOON,
      ),
    ).toBe('07:04 in Houston')
  })

  it('says nothing for a buyer at home, or without a zone', () => {
    expect(
      localTimeLine({ timeZone: 'Africa/Lagos', city: 'Lekki', country: 'NG', segment: 'local' }),
    ).toBeNull()
    expect(
      localTimeLine({ timeZone: null, city: 'Leeds', country: 'GB', segment: 'diaspora_uk' }),
    ).toBeNull()
  })
})

describe('clockIn', () => {
  it('gives up quietly on a zone this browser does not know', () => {
    expect(clockIn('Mars/Olympus_Mons', NOON)).toBeNull()
  })

  it('reads countries without "the" as they are', () => {
    expect(countryWithArticle('NG')).toBe('Nigeria')
  })
})

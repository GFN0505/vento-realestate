import { describe, expect, it } from 'vitest'
import {
  COUNTRIES,
  countryName,
  defaultCurrency,
  formatPhone,
  impliedTimeZone,
  needsTimeZone,
  segmentOf,
  toE164,
  zonesFor,
} from './countries'

describe('countries', () => {
  it('lists each country once, with a dialling code and real IANA zones', () => {
    const codes = COUNTRIES.map((c) => c.code)
    expect(new Set(codes).size).toBe(codes.length)
    for (const c of COUNTRIES) {
      expect(c.code).toMatch(/^[A-Z]{2}$/)
      expect(c.dial).toMatch(/^[1-9]\d{0,3}$/)
      expect(c.zones.length).toBeGreaterThan(0)
      for (const zone of c.zones) {
        expect(() => new Intl.DateTimeFormat('en', { timeZone: zone }), zone).not.toThrow()
      }
    }
  })

  it('names countries from Intl, not a table', () => {
    expect(countryName('GB')).toBe('United Kingdom')
    expect(countryName('NG')).toBe('Nigeria')
  })

  it.each([
    ['NG', 'local'],
    ['GB', 'diaspora_uk'],
    ['US', 'diaspora_us'],
    ['CA', 'diaspora_ca'],
    ['AE', 'diaspora_uae'],
    ['DE', 'other'],
    ['GH', 'other'],
  ])('puts %s in segment %s', (country, segment) => {
    expect(segmentOf(country)).toBe(segment)
  })

  it('has no segment without a country', () => {
    expect(segmentOf(null)).toBeNull()
    expect(segmentOf('')).toBeNull()
  })

  it.each([
    ['NG', 'NGN'],
    ['GB', 'GBP'],
    ['IE', 'EUR'],
    ['DE', 'EUR'],
    ['US', 'USD'],
    ['AE', 'USD'],
    [null, 'NGN'],
  ])('suggests %s buyers pay in %s', (country, currency) => {
    expect(defaultCurrency(country)).toBe(currency)
  })

  it('asks for a time zone only where the country has several', () => {
    expect(needsTimeZone('US')).toBe(true)
    expect(needsTimeZone('CA')).toBe(true)
    expect(needsTimeZone('AU')).toBe(true)
    expect(needsTimeZone('GB')).toBe(false)
    expect(needsTimeZone('NG')).toBe(false)
    expect(impliedTimeZone('GB')).toBe('Europe/London')
    expect(impliedTimeZone('US')).toBeNull()
    expect(zonesFor('US')[0]).toBe('America/New_York')
  })
})

describe('phone numbers', () => {
  it.each([
    ['NG', '0803 412 7781', '+2348034127781', '+234 803 412 7781'],
    ['GB', '07911 123456', '+447911123456', '+44 7911 123 456'],
    ['US', '(416) 555-0199', '+14165550199', '+1 416 555 0199'],
    ['GB', '+44 7700 900123', '+447700900123', '+44 7700 900 123'],
    ['NG', '01 270 4455', '+23412704455', '+234 1 270 4455'],
    ['NG', '09 461 2345', '+23494612345', '+234 9 461 2345'],
  ])('joins %s and %s as %s, shown %s', (country, national, e164, shown) => {
    expect(toE164(country, national)).toBe(e164)
    expect(formatPhone(e164)).toBe(shown)
  })

  it('refuses what is not a number, and leaves loose vendor phones as typed', () => {
    expect(toE164('NG', '12')).toBeNull()
    expect(toE164('XX', '08034127781')).toBeNull()
    expect(formatPhone('0803 000 4101')).toBe('0803 000 4101')
  })

  it('reads Jamaica before North America from the longer code', () => {
    expect(formatPhone('+18765550123')).toMatch(/^\+1876 /)
  })
})

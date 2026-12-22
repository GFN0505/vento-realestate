import { describe, expect, it } from 'vitest'
import {
  parseCountryCell,
  parseCurrencyCell,
  parseDateCell,
  parseMoneyCell,
  parseMoneyText,
  parsePercentCell,
  parseQuantityText,
} from './cells'

// The cell readers shared by every import (Sales slice 5 plan §8): money with suffixes and
// currencies, dates day first, percentages, currencies and countries.

const money = (text: string) => parseMoneyCell(text)

describe('parseMoneyCell', () => {
  it('reads 85m as eighty-five million naira-free, noting the suffix', () => {
    expect(money('85m')).toEqual({
      ok: true,
      value: '85000000.00',
      rounded: false,
      currency: null,
      suffix: 'm',
    })
  })

  it('reads the naira sign and thousands commas', () => {
    expect(money('₦85,000,000')).toMatchObject({ ok: true, value: '85000000.00', currency: 'NGN' })
    expect(money('85,000,000.00')).toMatchObject({ ok: true, value: '85000000.00', currency: null })
    expect(money('N85m')).toMatchObject({ value: '85000000.00', currency: 'NGN', suffix: 'm' })
  })

  it('reads £250k as pounds, and codes before or after the figure', () => {
    expect(money('£250k')).toMatchObject({ value: '250000.00', currency: 'GBP', suffix: 'k' })
    expect(money('USD 1,200')).toMatchObject({ value: '1200.00', currency: 'USD' })
    expect(money('1.5bn NGN')).toMatchObject({ value: '1500000000.00', currency: 'NGN' })
    expect(money('€90 000')).toMatchObject({ value: '90000.00', currency: 'EUR' })
  })

  it('never guesses a decimal comma', () => {
    expect(money('1.234,56')).toEqual({ ok: false, reason: 'ambiguous' })
  })

  it('never guesses a dotted thousands separator, but reads a point before a suffix', () => {
    expect(money('1.500')).toEqual({ ok: false, reason: 'ambiguous' })
    expect(money('₦85.000')).toEqual({ ok: false, reason: 'ambiguous' })
    // The BoQ's rates still read three decimals and round to the kobo.
    expect(parseMoneyText('0.005')).toMatchObject({ ok: true, value: '0.01' })
    expect(money('1.500m')).toMatchObject({ ok: true, value: '1500000.00' })
    expect(money('1.50')).toMatchObject({ ok: true, value: '1.50' })
    expect(parseQuantityText('1.500')).toEqual({ ok: true, value: '1.500', rounded: false })
  })

  it('refuses a bracketed or minus figure as negative', () => {
    expect(money('(5,000)')).toEqual({ ok: false, reason: 'negative' })
    expect(money('-5000')).toEqual({ ok: false, reason: 'negative' })
  })

  it('refuses words and two different currencies', () => {
    expect(money('nil')).toEqual({ ok: false, reason: 'unreadable' })
    expect(money('£250 USD')).toEqual({ ok: false, reason: 'unreadable' })
    expect(money('')).toBeNull()
  })

  it('keeps the BoQ reader as it was: no suffixes there', () => {
    expect(parseMoneyText('85m')).toEqual({ ok: false, reason: 'unreadable' })
    expect(parseMoneyText('₦9,800')).toEqual({ ok: true, value: '9800.00', rounded: false })
  })
})

describe('parseDateCell', () => {
  it('reads ISO and day/month/year', () => {
    expect(parseDateCell('2025-03-15')).toEqual({ ok: true, value: '2025-03-15', from: 'iso' })
    expect(parseDateCell('15/03/2025')).toMatchObject({
      value: '2025-03-15',
      from: 'day_month_year',
    })
    expect(parseDateCell('03/04/2025')).toMatchObject({ value: '2025-04-03' })
    expect(parseDateCell('15-03-25')).toMatchObject({ value: '2025-03-15' })
  })

  it('never reads month first: 03/15/2025 is invalid', () => {
    expect(parseDateCell('03/15/2025')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses a day the month lacks', () => {
    expect(parseDateCell('31/02/2025')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('reads words and Excel serials', () => {
    expect(parseDateCell('15 Mar 2025')).toMatchObject({ value: '2025-03-15', from: 'words' })
    expect(parseDateCell('1st September 2026')).toMatchObject({ value: '2026-09-01' })
    expect(parseDateCell('15-Mar-2025')).toMatchObject({ value: '2025-03-15' })
    expect(parseDateCell('45731')).toEqual({ ok: true, value: '2025-03-15', from: 'serial' })
  })

  it('treats a bare year and nonsense as unreadable', () => {
    expect(parseDateCell('2025')).toEqual({ ok: false, reason: 'unreadable' })
    expect(parseDateCell('15 Marchy 2025')).toEqual({ ok: false, reason: 'unreadable' })
    expect(parseDateCell(' ')).toBeNull()
  })
})

describe('parsePercentCell', () => {
  it('reads 30% as explicit and 30 as a bare number', () => {
    expect(parsePercentCell('30%')).toEqual({
      ok: true,
      value: '30.00',
      rounded: false,
      explicit: true,
    })
    expect(parsePercentCell('30')).toEqual({
      ok: true,
      value: '30.00',
      rounded: false,
      explicit: false,
    })
    expect(parsePercentCell('12.5 %')).toMatchObject({ value: '12.50', explicit: true })
  })

  it('refuses a figure that is no percentage', () => {
    expect(parsePercentCell('25,500,000')).toEqual({ ok: false, reason: 'out_of_range' })
    expect(parsePercentCell('101%')).toEqual({ ok: false, reason: 'out_of_range' })
    expect(parsePercentCell('-5%')).toEqual({ ok: false, reason: 'negative' })
  })
})

describe('currencies and countries', () => {
  it('reads codes, signs and words', () => {
    expect(parseCurrencyCell('naira')).toEqual({ ok: true, value: 'NGN' })
    expect(parseCurrencyCell('£')).toEqual({ ok: true, value: 'GBP' })
    expect(parseCurrencyCell('usd')).toEqual({ ok: true, value: 'USD' })
    expect(parseCurrencyCell('CAD')).toEqual({ ok: false, reason: 'unknown' })
  })

  it('reads codes, English names and common short names', () => {
    expect(parseCountryCell('ng')).toEqual({ ok: true, value: 'NG' })
    expect(parseCountryCell('United Kingdom')).toEqual({ ok: true, value: 'GB' })
    expect(parseCountryCell('UK')).toEqual({ ok: true, value: 'GB' })
    expect(parseCountryCell('Atlantis')).toEqual({ ok: false, reason: 'unknown' })
  })
})

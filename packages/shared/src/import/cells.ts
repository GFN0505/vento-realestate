import { Decimal } from '../common/decimal'
import type { Currency } from '../common/schemas'
import { COUNTRIES, countryByCode, countryName } from '../geo/countries'
import { isCalendarDay } from '../payments/dates'

// Spreadsheet cells as people type them (decision 0033), shared by every import kind: the BoQ's
// numbers, and the sales register's money ("85m", "₦85,000,000", "£250k"), dates (DD/MM/YYYY,
// never MM/DD), percentages, currencies and countries. Pure: the browser's preview suggests with
// them and the server reads every staged cell again with the same rules. Nothing here guesses
// where a reading is ambiguous: "1.234,56" or "03/15/2025" come back as problems to fix.

export type ParsedNumber =
  | { ok: true; value: string; rounded: boolean }
  | { ok: false; reason: 'unreadable' | 'negative' | 'too_large' | 'ambiguous' }

/** Thousands commas in their places, then an optional point: "1,234,567.89". */
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/

/** Spaces of every kind a spreadsheet or a pasted figure carries. */
const SPACES = /[\s  ]/g

/**
 * A plain number to `decimals` places (half up; `rounded` says so). Blank → null. The naira sign,
 * "N" or "NGN" in front and spaces go; a lone dash is nil; "(500)" or "-500" is negative and
 * refused; a decimal comma can't be told from a thousands comma, so it's `ambiguous`.
 */
export function parseNumber(text: string, decimals: number, maxWhole: number): ParsedNumber | null {
  let t = text.trim()
  if (t === '') return null
  // "₦9,800.00", "N9,800", "NGN 9 800": the currency and spaces go.
  t = t.replace(/^(₦|ngn|n)\s*/i, '').replace(SPACES, '')
  return readDigits(t, decimals, maxWhole, new Decimal(1))
}

/** The digits after any currency or suffix is taken off, times `scale`. */
function readDigits(
  t: string,
  decimals: number,
  maxWhole: number,
  scale: Decimal,
): ParsedNumber | null {
  // Accounting nil: a lone dash ("₦ -", "–") is zero.
  if (/^[-–—]$/.test(t)) {
    return { ok: true, value: new Decimal(0).toFixed(decimals), rounded: false }
  }
  if (/^\(.*\)$/.test(t) || /^[-–—]/.test(t)) return { ok: false, reason: 'negative' }
  let digits = t
  if (digits.includes(',')) {
    // "1.234,56" (a decimal comma) or "9,8": which is the point can't be told, so never guess.
    if (!GROUPED.test(digits)) {
      return { ok: false, reason: /^[\d.,]+$/.test(digits) ? 'ambiguous' : 'unreadable' }
    }
    digits = digits.replace(/,/g, '')
  }
  if (!/^\d+(\.\d+)?$/.test(digits)) return { ok: false, reason: 'unreadable' }
  const d = new Decimal(digits).times(scale)
  const value = d.toDecimalPlaces(decimals)
  if (value.trunc().toFixed(0).length > maxWhole) return { ok: false, reason: 'too_large' }
  return { ok: true, value: value.toFixed(decimals), rounded: !value.eq(d) }
}

/** Money as the file shows it, to the kobo (rounded half up, `rounded` says so). Blank → null. */
export function parseMoneyText(text: string | null | undefined): ParsedNumber | null {
  return parseNumber(text ?? '', 2, 12)
}

/** A quantity, kept to 3 decimals. Blank → null. */
export function parseQuantityText(text: string | null | undefined): ParsedNumber | null {
  return parseNumber(text ?? '', 3, 11)
}

// ---------------------------------------------------------------------------------------------
// Currencies

/** What a currency cell or a money cell's sign may say, lower case. */
const CURRENCY_WORDS: Readonly<Record<string, Currency>> = {
  ngn: 'NGN',
  '₦': 'NGN',
  n: 'NGN',
  naira: 'NGN',
  usd: 'USD',
  $: 'USD',
  us$: 'USD',
  dollar: 'USD',
  dollars: 'USD',
  'us dollar': 'USD',
  'us dollars': 'USD',
  gbp: 'GBP',
  '£': 'GBP',
  pound: 'GBP',
  pounds: 'GBP',
  sterling: 'GBP',
  'pounds sterling': 'GBP',
  eur: 'EUR',
  '€': 'EUR',
  euro: 'EUR',
  euros: 'EUR',
}

/** A currency cell: "NGN", "₦", "naira", "$", "GBP", "€"… Blank → null; anything else is unknown. */
export function parseCurrencyCell(
  text: string | null | undefined,
): { ok: true; value: Currency } | { ok: false; reason: 'unknown' } | null {
  const t = (text ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  if (t === '') return null
  const value = CURRENCY_WORDS[t]
  return value ? { ok: true, value } : { ok: false, reason: 'unknown' }
}

// ---------------------------------------------------------------------------------------------
// Money with a currency and a suffix (the sales register)

export const MONEY_SUFFIXES = ['k', 'm', 'bn'] as const
export type MoneySuffix = (typeof MONEY_SUFFIXES)[number]

const SUFFIX_SCALE: Readonly<Record<MoneySuffix, string>> = {
  k: '1000',
  m: '1000000',
  bn: '1000000000',
}

/** "85m", "85 million", "1.2bn", "1.2 billion", "250k", "250 thousand". */
const SUFFIX_WORDS: readonly [RegExp, MoneySuffix][] = [
  [/(bn|billion|b)$/i, 'bn'],
  [/(m|mn|mil|million)$/i, 'm'],
  [/(k|thousand)$/i, 'k'],
]

/** A leading sign or code, longest first so "US$" isn't read as "$". */
const LEADING_CURRENCY = /^(us\$|ngn|usd|gbp|eur|₦|\$|£|€|n)/i
/** A trailing code: "85,000,000 NGN", "250k GBP". */
const TRAILING_CURRENCY = /(ngn|usd|gbp|eur)$/i

export type ParsedMoneyCell =
  | {
      ok: true
      /** 2-dp text. */
      value: string
      rounded: boolean
      /** The sign or code written with the figure; null when it had none. */
      currency: Currency | null
      /** A "k", "m" or "bn" the figure was multiplied by: the preview always says how it read it. */
      suffix: MoneySuffix | null
    }
  | { ok: false; reason: 'unreadable' | 'negative' | 'too_large' | 'ambiguous' }

/**
 * A money cell from a sales register: an optional currency sign or code (front or back), the
 * figure, and an optional k/m/bn suffix. "₦85,000,000", "85m", "N85m", "£250k", "1.2bn",
 * "85,000,000.00 NGN". Blank → null. Every other rule is `parseNumber`'s, to the kobo.
 */
export function parseMoneyCell(text: string | null | undefined): ParsedMoneyCell | null {
  let t = (text ?? '').trim().replace(SPACES, '')
  if (t === '') return null
  let currency: Currency | null = null
  const lead = LEADING_CURRENCY.exec(t)
  // "n" alone in front is naira only before a digit: "nil" or "na" stay unreadable.
  if (lead?.[0] && (lead[0].toLowerCase() !== 'n' || /^n[\d(.-]/i.test(t))) {
    currency = CURRENCY_WORDS[lead[0].toLowerCase()] ?? null
    t = t.slice(lead[0].length)
  }
  const trail = TRAILING_CURRENCY.exec(t)
  if (trail?.[0]) {
    const tail = CURRENCY_WORDS[trail[0].toLowerCase()] ?? null
    if (currency && tail !== currency) return { ok: false, reason: 'unreadable' }
    currency = tail
    t = t.slice(0, -trail[0].length)
  }
  let suffix: MoneySuffix | null = null
  for (const [pattern, s] of SUFFIX_WORDS) {
    const m = pattern.exec(t)
    // Only after a digit: "m" alone, or a word, isn't a figure.
    if (m && /\d$/.test(t.slice(0, m.index))) {
      suffix = s
      t = t.slice(0, m.index)
      break
    }
  }
  // A sales register's "1.500" or "85.000" is a dotted thousands separator as often as a tenth
  // of a kobo, so never guess. With a suffix ("1.500m") the point is a point. (The BoQ's rates
  // keep reading three decimals and rounding to the kobo, as they always have.)
  if (!suffix && !t.includes(',') && /^\d{1,3}\.\d{3}$/.test(t)) {
    return { ok: false, reason: 'ambiguous' }
  }
  const scale = new Decimal(suffix ? SUFFIX_SCALE[suffix] : 1)
  const read = readDigits(t, 2, 12, scale)
  if (!read) return { ok: false, reason: 'unreadable' }
  if (!read.ok) return read
  return { ...read, currency, suffix }
}

// ---------------------------------------------------------------------------------------------
// Percentages

export type ParsedPercent =
  | {
      ok: true
      /** 2-dp text, 0–100. */
      value: string
      rounded: boolean
      /** Written with a % sign: "30%" (a bare "30" is read as a percentage only where asked). */
      explicit: boolean
    }
  | { ok: false; reason: 'unreadable' | 'negative' | 'ambiguous' | 'out_of_range' }

/** "30%", "30 %", "12.5", "30" → 2-dp text from 0 to 100. Blank → null. */
export function parsePercentCell(text: string | null | undefined): ParsedPercent | null {
  let t = (text ?? '').trim().replace(SPACES, '')
  if (t === '') return null
  const explicit = t.endsWith('%')
  if (explicit) t = t.slice(0, -1)
  if (t === '') return { ok: false, reason: 'unreadable' }
  const read = readDigits(t, 2, 3, new Decimal(1))
  if (!read) return { ok: false, reason: 'unreadable' }
  if (!read.ok) {
    return { ok: false, reason: read.reason === 'too_large' ? 'out_of_range' : read.reason }
  }
  if (new Decimal(read.value).gt(100)) return { ok: false, reason: 'out_of_range' }
  return { ok: true, value: read.value, rounded: read.rounded, explicit }
}

// ---------------------------------------------------------------------------------------------
// Dates

export type ParsedDate =
  | {
      ok: true
      /** ISO calendar day. */
      value: string
      /** How it was written, so the preview can say "Read 03/04/2025 as 3 Apr 2025". */
      from: 'iso' | 'day_month_year' | 'words' | 'serial'
    }
  | { ok: false; reason: 'unreadable' | 'invalid' }

const MONTH_WORDS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

const pad2 = (n: number) => String(n).padStart(2, '0')

function isoOf(year: number, month: number, day: number): ParsedDate {
  if (year < 1900 || year > 2999) return { ok: false, reason: 'invalid' }
  const value = `${year}-${pad2(month)}-${pad2(day)}`
  return isCalendarDay(value) ? { ok: true, value, from: 'iso' } : { ok: false, reason: 'invalid' }
}

/** Two-digit years are this century up to 69 ("25" → 2025), the last from 70 ("98" → 1998). */
const fullYear = (y: string) => {
  const n = Number(y)
  if (y.length === 4) return n
  return n < 70 ? 2000 + n : 1900 + n
}

/** Excel's day 1 is 1 Jan 1900 and it counts a 29 Feb 1900 that never was: day 0 is 30 Dec 1899. */
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30)
/** Serials from 1 Jan 1960 to 31 Dec 2099: a bare "2025" is a year, not a date. */
const SERIAL_MIN = 21_916
const SERIAL_MAX = 73_050

/**
 * A date cell: ISO ("2025-03-15", a time after it ignored), day/month/year with `/`, `-` or `.`
 * ("15/03/2025", "15-03-25"; never month first: "03/15/2025" is invalid, not 15 March), words
 * ("15 Mar 2025", "15-Mar-2025", "15th March 2025") or an Excel serial ("45731"). Blank → null.
 */
export function parseDateCell(text: string | null | undefined): ParsedDate | null {
  const t = (text ?? '').trim().replace(/\s+/g, ' ')
  if (t === '') return null
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(t)
  if (iso) return withFrom(isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3])), 'iso')
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(t)
  if (dmy) {
    return withFrom(isoOf(fullYear(dmy[3] ?? ''), Number(dmy[2]), Number(dmy[1])), 'day_month_year')
  }
  const words = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([a-z]{3,9})\.?,?[ -](\d{4}|\d{2})$/i.exec(t)
  if (words) {
    const word = words[2] ?? ''
    const month = MONTH_WORDS[word.toLowerCase().slice(0, 3)]
    if (!month || !monthWordFits(word, month)) return { ok: false, reason: 'unreadable' }
    return withFrom(isoOf(fullYear(words[3] ?? ''), month, Number(words[1])), 'words')
  }
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const serial = new Decimal(t).floor()
    if (serial.lt(SERIAL_MIN) || serial.gt(SERIAL_MAX)) return { ok: false, reason: 'unreadable' }
    const day = new Date(EXCEL_EPOCH_UTC + serial.toNumber() * 86_400_000)
    return withFrom(isoOf(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()), 'serial')
  }
  return { ok: false, reason: 'unreadable' }
}

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const

/** "Mar", "March" and "Sept" fit March and September; "Marchy" doesn't. */
function monthWordFits(word: string, month: number): boolean {
  const w = word.toLowerCase()
  const full = MONTH_NAMES[month - 1] ?? ''
  return w.length >= 3 && (full.startsWith(w) || (month === 9 && w === 'sept'))
}

function withFrom(d: ParsedDate, from: Extract<ParsedDate, { ok: true }>['from']): ParsedDate {
  return d.ok ? { ...d, from } : d
}

// ---------------------------------------------------------------------------------------------
// Countries

/** Names people write that the browser's own country names don't give. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  uk: 'GB',
  'great britain': 'GB',
  britain: 'GB',
  england: 'GB',
  scotland: 'GB',
  wales: 'GB',
  'northern ireland': 'GB',
  usa: 'US',
  'u.s.a.': 'US',
  'u.s.': 'US',
  america: 'US',
  'united states of america': 'US',
  uae: 'AE',
  dubai: 'AE',
  holland: 'NL',
  'south africa': 'ZA',
  "cote d'ivoire": 'CI',
  'ivory coast': 'CI',
}

let byName: Map<string, string> | null = null

/** Every listed country by its English name, lower case, built once on first use. */
function countriesByName(): Map<string, string> {
  if (!byName) {
    byName = new Map(COUNTRIES.map((c) => [countryName(c.code, 'en').toLowerCase(), c.code]))
  }
  return byName
}

/** A country cell: "NG", "ng", "Nigeria", "United Kingdom", "UK". Blank → null. */
export function parseCountryCell(
  text: string | null | undefined,
): { ok: true; value: string } | { ok: false; reason: 'unknown' } | null {
  const t = (text ?? '').trim().replace(/\s+/g, ' ')
  if (t === '') return null
  if (/^[a-z]{2}$/i.test(t) && countryByCode(t.toUpperCase())) {
    return { ok: true, value: t.toUpperCase() }
  }
  const lower = t.toLowerCase()
  const code = COUNTRY_ALIASES[lower] ?? countriesByName().get(lower)
  return code ? { ok: true, value: code } : { ok: false, reason: 'unknown' }
}

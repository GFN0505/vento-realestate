import type { ContactSegment } from '../contacts/catalog'
import { E164_PATTERN } from '../contacts/phone'

// Countries of residence (Sales slice 2 plan §2, §4): ISO 3166-1 alpha-2, the dialling code and
// the IANA time zones, primary first. Names come from Intl.DisplayNames, so none are stored here.
// The list covers where Nigerian buyers live; a country added later is one line. Loaded only by
// the buyer sheet and the API, never by Home (bundle-check FORBIDDEN).

export type Country = {
  code: string
  /** Without the plus: "234", "44", "1876". */
  dial: string
  /** IANA zones, primary first; more than one means the form asks which. */
  zones: readonly string[]
}

// code dial zone[,zone…] | …  (one string keeps the table small in the buyer sheet's chunk)
const DATA =
  'NG 234 Africa/Lagos|GB 44 Europe/London|US 1 America/New_York,America/Chicago,America/Denver,America/Phoenix,America/Los_Angeles,America/Anchorage,Pacific/Honolulu|' +
  'CA 1 America/Toronto,America/Halifax,America/St_Johns,America/Winnipeg,America/Regina,America/Edmonton,America/Vancouver|' +
  'AE 971 Asia/Dubai|IE 353 Europe/Dublin|DE 49 Europe/Berlin|FR 33 Europe/Paris|NL 31 Europe/Amsterdam|' +
  'BE 32 Europe/Brussels|IT 39 Europe/Rome|ES 34 Europe/Madrid,Atlantic/Canary|PT 351 Europe/Lisbon,Atlantic/Azores|' +
  'AT 43 Europe/Vienna|CH 41 Europe/Zurich|SE 46 Europe/Stockholm|NO 47 Europe/Oslo|DK 45 Europe/Copenhagen|' +
  'FI 358 Europe/Helsinki|PL 48 Europe/Warsaw|GR 30 Europe/Athens|CY 357 Asia/Nicosia|MT 356 Europe/Malta|' +
  'LU 352 Europe/Luxembourg|EE 372 Europe/Tallinn|LV 371 Europe/Riga|LT 370 Europe/Vilnius|SK 421 Europe/Bratislava|' +
  'SI 386 Europe/Ljubljana|HR 385 Europe/Zagreb|CZ 420 Europe/Prague|HU 36 Europe/Budapest|RO 40 Europe/Bucharest|' +
  'BG 359 Europe/Sofia|UA 380 Europe/Kyiv|RU 7 Europe/Moscow,Asia/Yekaterinburg,Asia/Novosibirsk,Asia/Vladivostok|' +
  'TR 90 Europe/Istanbul|IL 972 Asia/Jerusalem|SA 966 Asia/Riyadh|QA 974 Asia/Qatar|KW 965 Asia/Kuwait|' +
  'BH 973 Asia/Bahrain|OM 968 Asia/Muscat|LB 961 Asia/Beirut|JO 962 Asia/Amman|EG 20 Africa/Cairo|' +
  'MA 212 Africa/Casablanca|DZ 213 Africa/Algiers|TN 216 Africa/Tunis|LY 218 Africa/Tripoli|GH 233 Africa/Accra|' +
  'BJ 229 Africa/Porto-Novo|TG 228 Africa/Lome|CI 225 Africa/Abidjan|SN 221 Africa/Dakar|GM 220 Africa/Banjul|' +
  'SL 232 Africa/Freetown|LR 231 Africa/Monrovia|GN 224 Africa/Conakry|ML 223 Africa/Bamako|BF 226 Africa/Ouagadougou|' +
  'NE 227 Africa/Niamey|TD 235 Africa/Ndjamena|CM 237 Africa/Douala|GA 241 Africa/Libreville|GQ 240 Africa/Malabo|' +
  'CG 242 Africa/Brazzaville|CD 243 Africa/Kinshasa,Africa/Lubumbashi|AO 244 Africa/Luanda|KE 254 Africa/Nairobi|' +
  'UG 256 Africa/Kampala|TZ 255 Africa/Dar_es_Salaam|RW 250 Africa/Kigali|ET 251 Africa/Addis_Ababa|' +
  'ZA 27 Africa/Johannesburg|ZW 263 Africa/Harare|ZM 260 Africa/Lusaka|BW 267 Africa/Gaborone|NA 264 Africa/Windhoek|' +
  'MZ 258 Africa/Maputo|MW 265 Africa/Blantyre|SD 249 Africa/Khartoum|IN 91 Asia/Kolkata|PK 92 Asia/Karachi|' +
  'BD 880 Asia/Dhaka|LK 94 Asia/Colombo|CN 86 Asia/Shanghai|HK 852 Asia/Hong_Kong|JP 81 Asia/Tokyo|KR 82 Asia/Seoul|' +
  'SG 65 Asia/Singapore|MY 60 Asia/Kuala_Lumpur|TH 66 Asia/Bangkok|VN 84 Asia/Ho_Chi_Minh|PH 63 Asia/Manila|' +
  'ID 62 Asia/Jakarta,Asia/Makassar,Asia/Jayapura|' +
  'AU 61 Australia/Sydney,Australia/Melbourne,Australia/Brisbane,Australia/Adelaide,Australia/Darwin,Australia/Perth,Australia/Hobart|' +
  'NZ 64 Pacific/Auckland|BR 55 America/Sao_Paulo,America/Manaus,America/Fortaleza|AR 54 America/Argentina/Buenos_Aires|' +
  'CL 56 America/Santiago|CO 57 America/Bogota|PE 51 America/Lima|MX 52 America/Mexico_City,America/Cancun,America/Tijuana|' +
  'JM 1876 America/Jamaica|TT 1868 America/Port_of_Spain|BB 1246 America/Barbados'

export const COUNTRIES: readonly Country[] = DATA.split('|').map((entry) => {
  const [code = '', dial = '', zones = ''] = entry.split(' ')
  return { code, dial, zones: zones.split(',') }
})

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c]))

/** Longest dialling codes first, so "+1876…" is Jamaica before it is "+1". */
const BY_DIAL = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length)

export function countryByCode(code: string | null | undefined): Country | null {
  return code ? (BY_CODE.get(code) ?? null) : null
}

export function isCountryCode(code: string): boolean {
  return BY_CODE.has(code)
}

/** "United Kingdom", from the browser's or server's own names (no table to ship). */
export function countryName(code: string, locale = 'en-NG'): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * Where a buyer lives, as `contact_segment()` in migration 0049 works it out: keep the two equal
 * (the parity test in apps/api checks every listed country).
 */
export function segmentOf(country: string | null | undefined): ContactSegment | null {
  switch (country) {
    case null:
    case undefined:
    case '':
      return null
    case 'NG':
      return 'local'
    case 'GB':
      return 'diaspora_uk'
    case 'US':
      return 'diaspora_us'
    case 'CA':
      return 'diaspora_ca'
    case 'AE':
      return 'diaspora_uae'
    default:
      return 'other'
  }
}

const EUROZONE = new Set([
  'AT',
  'BE',
  'HR',
  'CY',
  'EE',
  'FI',
  'FR',
  'DE',
  'GR',
  'IE',
  'IT',
  'LV',
  'LT',
  'LU',
  'MT',
  'NL',
  'PT',
  'SK',
  'SI',
  'ES',
])

/** The currency a buyer usually pays in: a hint for slice 3's subscription, never stored. */
export function defaultCurrency(country: string | null | undefined): 'NGN' | 'GBP' | 'EUR' | 'USD' {
  if (!country || country === 'NG') return 'NGN'
  if (country === 'GB') return 'GBP'
  return EUROZONE.has(country) ? 'EUR' : 'USD'
}

/** The country's time zones, primary first (empty for one we don't list). */
export function zonesFor(country: string | null | undefined): readonly string[] {
  return countryByCode(country)?.zones ?? []
}

/** Only countries with several zones ask which one (plan question 7). */
export function needsTimeZone(country: string | null | undefined): boolean {
  return zonesFor(country).length > 1
}

/** The zone a single-zone country implies; null where the person must choose. */
export function impliedTimeZone(country: string | null | undefined): string | null {
  const zones = zonesFor(country)
  return zones.length === 1 ? (zones[0] ?? null) : null
}

/**
 * "+44" + "07911 123456" → "+447911123456": digits only, without the trunk 0 most countries
 * write nationally (Italy keeps it). Null when the result isn't E.164.
 */
export function toE164(country: string, national: string): string | null {
  const c = countryByCode(country)
  if (!c) return null
  const digits = national.replace(/\D/g, '')
  const local = country === 'IT' ? digits : digits.replace(/^0+/, '')
  // Pasted with its own code ("+44 7911 …"): already international.
  const e164 = national.trim().startsWith('+') ? `+${digits}` : `+${c.dial}${local}`
  return E164_PATTERN.test(e164) ? e164 : null
}

/** The country an E.164 number dials, by its longest matching code. */
export function dialCountry(e164: string): Country | null {
  const digits = e164.replace(/^\+/, '')
  return BY_DIAL.find((c) => digits.startsWith(c.dial)) ?? null
}

/** Groups national digits for reading: "8034127781" → "803 412 7781", "7911123456" → "7911 123 456". */
function groupNational(dial: string, n: string): string {
  if (n.length === 10 && dial === '44') return `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}`
  // Nigerian landlines: a one- or two-digit area code, then seven digits ("1 270 4455").
  if (dial === '234' && n.length === 8) return `${n[0]} ${n.slice(1, 4)} ${n.slice(4)}`
  if (dial === '234' && n.length === 9) return `${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5)}`
  if (n.length === 10) return `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`
  const groups: string[] = []
  let rest = n
  while (rest.length > 4) {
    groups.push(rest.slice(0, 3))
    rest = rest.slice(3)
  }
  if (rest) groups.push(rest)
  return groups.join(' ')
}

/** "+447911123456" → "+44 7911 123 456". Anything that isn't E.164 comes back as it was. */
export function formatPhone(phone: string): string {
  if (!E164_PATTERN.test(phone)) return phone
  const c = dialCountry(phone)
  if (!c) return phone
  return `+${c.dial} ${groupNational(c.dial, phone.slice(1 + c.dial.length))}`
}

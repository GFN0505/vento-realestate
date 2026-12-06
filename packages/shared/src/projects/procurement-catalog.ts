import { Decimal, toMoneyString } from '../common/decimal'
import { lineAmount } from './costs-catalog'
import { daysBetween } from './days'

// Projects & site, slice 4 (plan §2, §5): vendors' trades and registrations, procurement limits
// and the pure rules the API and the screens share. No zod here. Money is Decimal on the stored
// kobo values, never floats; dates are Lagos calendar days passed in, never the clock.

export const VENDOR_TRADES = [
  'cement_blocks',
  'steel',
  'aggregates',
  'roofing',
  'finishing',
  'electrical',
  'plumbing',
  'piling_foundations',
  'glazing',
  'haulage',
  'plant_hire',
  'other',
] as const
export type VendorTrade = (typeof VENDOR_TRADES)[number]

export const VENDOR_TRADE_LABELS: Record<VendorTrade, string> = {
  cement_blocks: 'Cement and blocks',
  steel: 'Steel',
  aggregates: 'Aggregates',
  roofing: 'Roofing',
  finishing: 'Finishing',
  electrical: 'Electrical',
  plumbing: 'Plumbing',
  piling_foundations: 'Piling and foundations',
  glazing: 'Glazing',
  haulage: 'Haulage',
  plant_hire: 'Plant hire',
  other: 'Other',
}

/** A vendor names 1 to 5 trades. */
export const MAX_VENDOR_TRADES = 5
export const PAYMENT_TERMS_MAX = 120

export const REGISTRATION_BODIES = ['coren', 'corbon', 'arcon', 'other'] as const
export type RegistrationBody = (typeof REGISTRATION_BODIES)[number]

export const REGISTRATION_BODY_LABELS: Record<RegistrationBody, string> = {
  coren: 'COREN',
  corbon: 'CORBON',
  arcon: 'ARCON',
  other: 'Other',
}

/** A registration's number and an *Other* body's name: 2–40 characters. */
export const REGISTRATION_TEXT_MIN = 2
export const REGISTRATION_TEXT_MAX = 40
/** Expiry dates before this are typing mistakes. */
export const REGISTRATION_EXPIRY_FLOOR = '2000-01-01'

export const REGISTRATION_STATES = ['valid', 'expiring', 'expired'] as const
export type RegistrationState = (typeof REGISTRATION_STATES)[number]

/** From this many days before expiry, a registration reads amber "expires on …". */
export const EXPIRY_WARNING_DAYS = 30
/** Under this many POs a scorecard reads "Not enough history" (spec question 15). */
export const SCORECARD_MIN_POS = 3

export const MAX_PO_LINES = 100
export const MAX_REQUEST_LINES = 50
export const MAX_DELIVERY_PHOTOS = 10

/**
 * A registration's state on `today` (Lagos): expiring from 30 days before its expiry date up to
 * and including that day, expired the day after.
 */
export function registrationState(expiresOn: string, today: string): RegistrationState {
  const left = daysBetween(today, expiresOn)
  if (left < 0) return 'expired'
  return left <= EXPIRY_WARNING_DAYS ? 'expiring' : 'valid'
}

/** "COREN", or an *Other* body's own name ("NIOB"). */
export function registrationBodyName(body: RegistrationBody, bodyOther: string | null): string {
  return body === 'other' && bodyOther ? bodyOther : REGISTRATION_BODY_LABELS[body]
}

/** The scorecard's figures (worked out, never stored): percents to 1 decimal, as text. */
export type ScorecardFigures = {
  basedOn: number
  onTimePercent: string | null
  priceVsLibraryPercent: string | null
  acceptedPercent: string | null
}

/** Enough POs for the scorecard to mean something. */
export function hasHistory(s: Pick<ScorecardFigures, 'basedOn'>): boolean {
  return s.basedOn >= SCORECARD_MIN_POS
}

const posWords = (n: number) => (n === 1 ? '1 PO' : `${n} POs`)
const wholePercent = (pct: string) => `${new Decimal(pct).toDecimalPlaces(0).toFixed(0)}%`

/** The picker's and the list's line: "On time 92% · 4 POs", or "Not enough history". */
export function scoreWords(s: ScorecardFigures): string {
  if (!hasHistory(s)) return 'Not enough history'
  if (s.onTimePercent === null) return `Based on ${posWords(s.basedOn)}`
  return `On time ${wholePercent(s.onTimePercent)} · ${posWords(s.basedOn)}`
}

/** "+3.1% vs library", "−2.0% vs library", "Same as library". */
export function priceWords(priceVsLibraryPercent: string): string {
  const pct = new Decimal(priceVsLibraryPercent).toDecimalPlaces(1)
  if (pct.isZero()) return 'Same as library'
  return `${pct.isNeg() ? '−' : '+'}${pct.abs().toFixed(1)}% vs library`
}

/**
 * A PO's money (plan §2): each line's amount rounded to the kobo, subtotal = Σ amounts, VAT =
 * round(subtotal × rate ÷ 100, 2) when the vendor is VAT registered (`vatRate` null otherwise),
 * total = subtotal + VAT. Rounds half up, as Postgres `round(…, 2)` does.
 */
export function poTotals(
  lines: readonly { quantity: string; rate: string }[],
  vatRate: string | null,
): { subtotal: string; vatAmount: string; total: string } {
  const subtotal = lines.reduce((a, l) => a.plus(lineAmount(l.quantity, l.rate)), new Decimal(0))
  const vat = vatRate === null ? new Decimal(0) : subtotal.times(vatRate).div(100)
  const vatAmount = toMoneyString(vat)
  return {
    subtotal: toMoneyString(subtotal),
    vatAmount,
    total: toMoneyString(subtotal.plus(vatAmount)),
  }
}

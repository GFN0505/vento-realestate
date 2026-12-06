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

// Requests and purchase orders (slice 4 PR 4, plan §2) ---------------------------------------

export const MATERIAL_REQUEST_STATUSES = ['open', 'ordered', 'cancelled'] as const
export type MaterialRequestStatus = (typeof MATERIAL_REQUEST_STATUSES)[number]

export const MATERIAL_REQUEST_STATUS_LABELS: Record<MaterialRequestStatus, string> = {
  open: 'Waiting for a PO',
  ordered: 'On a PO',
  cancelled: 'Cancelled',
}

/** The machine in plan §2; `waiting` is a draft with a pending approval request, not a status. */
export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'approved',
  'partially_received',
  'received',
  'closed',
  'cancelled',
] as const
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number]

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  approved: 'Approved',
  partially_received: 'Partly received',
  received: 'Received',
  closed: 'Closed',
  cancelled: 'Cancelled',
}

/** Approved and still expecting goods: these lines are committed cost (plan §2 *Costs*). */
export const OPEN_PO_STATUSES = [
  'approved',
  'partially_received',
] as const satisfies readonly PurchaseOrderStatus[]
/** Issued at some point: these POs order quantity off the BoQ and hold `po` rates. */
export const ISSUED_PO_STATUSES = [
  'approved',
  'partially_received',
  'received',
  'closed',
] as const satisfies readonly PurchaseOrderStatus[]

/** The list's chips: `waiting` is a draft with a pending request, `open` approved or partly received. */
export const PO_LIST_FILTERS = [
  'draft',
  'waiting',
  'open',
  'received',
  'closed',
  'cancelled',
] as const
export type PoListFilter = (typeof PO_LIST_FILTERS)[number]

export const PO_LINE_KINDS = ['goods', 'work'] as const
export type PoLineKind = (typeof PO_LINE_KINDS)[number]

export const PO_APPROVAL_BASES = ['no_rule', 'rule'] as const
export type PoApprovalBasis = (typeof PO_APPROVAL_BASES)[number]

export const PO_WARNINGS = ['no_tin', 'registration_expiring', 'registration_expired'] as const
export type PoWarning = (typeof PO_WARNINGS)[number]

/** Site contact name and phone on a PO's *Deliver to*. */
export const SITE_CONTACT_NAME_MAX = 80
export const SITE_CONTACT_PHONE_MAX = 20
/** A request's note. */
export const REQUEST_NOTE_MAX = 500
/** Cancel and close reasons: 3–300 characters. */
export const PROCUREMENT_REASON_MIN = 3
export const PROCUREMENT_REASON_MAX = 300

/** "MR-0012": a material request's number, given when it's sent. */
export function requestReference(n: number): string {
  return `MR-${String(n).padStart(4, '0')}`
}

/** "PO-0007": a purchase order's number, given when the draft is made (question 16). */
export function poReference(n: number): string {
  return `PO-${String(n).padStart(4, '0')}`
}

/**
 * What's still to arrive on a PO line: ordered − accepted, never below 0. Quantities are
 * 3-decimal text; the result is too.
 */
export function leftOnLine(quantity: string, accepted: string): string {
  const left = new Decimal(quantity).minus(accepted)
  return (left.isNeg() ? new Decimal(0) : left).toFixed(3)
}

/** A line's committed cost while its PO is open: round((quantity − accepted) × rate, 2). */
export function committedOnLine(quantity: string, accepted: string, rate: string): string {
  return lineAmount(leftOnLine(quantity, accepted), rate)
}

/** "₦1,200 above BoQ": the line rate over its BoQ snapshot, or null when not above. */
export function aboveBoq(rate: string, boqRate: string | null): string | null {
  if (boqRate === null) return null
  const over = new Decimal(rate).minus(boqRate)
  return over.gt(0) ? toMoneyString(over) : null
}

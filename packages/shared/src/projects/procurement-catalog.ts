import { Decimal, toMoneyString } from '../common/decimal'
import { lineAmount } from './costs-catalog'
import { addDays, daysBetween } from './days'
import { unitFor } from './units'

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
 * A 3-decimal quantity ("2000", "12.5", "0.125") as whole thousandths (2000000, 12500, 125).
 * numeric(14,3) tops out near 1e14 thousandths, well inside a safe integer, so the receive form
 * does its arithmetic without decimal.js (plan §8: its chunk stays small).
 */
export function toMilli(quantity: string): number {
  const m = /^(-?)(\d*)(?:\.(\d{0,3}))?$/.exec(quantity.trim())
  if (!m) throw new Error(`Not a quantity: ${quantity}`)
  const whole = Number(m[2] || '0') * 1000 + Number((m[3] ?? '').padEnd(3, '0'))
  return m[1] === '-' ? -whole : whole
}

/** Whole thousandths back to 3-decimal text: 12500 → "12.500". */
export function fromMilli(milli: number): string {
  const sign = milli < 0 ? '-' : ''
  const abs = Math.abs(milli)
  return `${sign}${Math.floor(abs / 1000)}.${String(abs % 1000).padStart(3, '0')}`
}

/**
 * What's still to arrive on a PO line: ordered − accepted, never below 0. Quantities are
 * 3-decimal text; the result is too. Integer thousandths, so the phone's chunk needs no Decimal.
 */
export function leftOnLine(quantity: string, accepted: string): string {
  return fromMilli(Math.max(0, toMilli(quantity) - toMilli(accepted)))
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

// Goods received (slice 4 PR 6, plan §2) ------------------------------------------------------

/** Why part of a delivery was turned away; `other` needs a note. */
export const REJECT_REASONS = ['damaged', 'wrong_item', 'short', 'other'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]

export const REJECT_REASON_LABELS: Record<RejectReason, string> = {
  damaged: 'Damaged',
  wrong_item: 'Wrong item',
  short: 'Short',
  other: 'Other',
}

/** A receipt is for the save day or up to this many days before (30 when it waited offline). */
export const GOODS_BACK_DAYS = 7
export const GOODS_QUEUED_BACK_DAYS = 30
/** Signed for by: a name, 2–80 characters. */
export const SIGNED_FOR_MIN = 2
export const SIGNED_FOR_MAX = 80
export const DELIVERY_NOTE_NUMBER_MAX = 40
export const REJECT_NOTE_MAX = 200
/** Open POs the receive form caches for offline use (plan §5 `goodsSetup`). */
export const GOODS_SETUP_POS = 50

/**
 * The receive form's words, shared by the schema and the form, which checks them on the phone
 * without zod (its chunk is precached and must stay small, plan §8). The schema test proves the
 * two agree.
 */
export const GOODS_MESSAGES = {
  photoNeeded: 'Add a photo of the delivery note.',
  tooManyPhotos: `Add up to ${MAX_DELIVERY_PHOTOS} photos of the delivery note.`,
  nothingReceived: 'Enter what was accepted or rejected on at least one line.',
  rejectReason: 'Say why it was rejected.',
  rejectNote: 'Say what was wrong.',
  rejectNoteLong: `Use ${REJECT_NOTE_MAX} characters or fewer`,
  signedFor: 'Enter who signed for the delivery',
  signedForLong: `Use ${SIGNED_FOR_MAX} characters or fewer`,
  deliveryNoteLong: `Use ${DELIVERY_NOTE_NUMBER_MAX} characters or fewer`,
  quantity: 'Enter a quantity like 1200 or 12.5',
  lineTwice: 'Enter each PO line once',
  photoTwice: 'Add each photo once',
  receivedOnFuture: 'Pick today or an earlier day.',
  raiseAnother: 'Raise another PO for the extra.',
  receivedOnFarFromSave: `Pick a day within ${GOODS_BACK_DAYS} days of when the delivery was saved.`,
  receivedOnTooOld: `Pick a day in the last ${GOODS_BACK_DAYS} days.`,
  receivedOnTooOldQueued: `This delivery waited on the phone for over ${GOODS_QUEUED_BACK_DAYS} days. Enter it again with today's date.`,
} as const

/** "GRN-0003": a goods-received note's number, given by the server (offline ones on sync). */
export function grnReference(n: number): string {
  return `GRN-${String(n).padStart(4, '0')}`
}

/**
 * The days a delivery may be received on, from the Lagos day it reached Vento: back 7 days, or
 * 30 when it waited in the outbox, and never before the PO was approved.
 */
export function receivedOnWindow(
  today: string,
  queued: boolean,
  approvedOn: string,
): { from: string; to: string } {
  const back = addDays(today, -(queued ? GOODS_QUEUED_BACK_DAYS : GOODS_BACK_DAYS))
  return { from: back > approvedOn ? back : approvedOn, to: today }
}

/** "1,200" or "12.5": a 3-decimal quantity as people read it, without Decimal. */
function qtyWords(quantity: string): string {
  const [whole = '0', fraction = ''] = fromMilli(toMilli(quantity)).split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${kept ? `.${kept}` : ''}`
}

/**
 * Over-receipt, naming what's left and the line: "Only 400 bags are left on PO-0007 for Cement
 * 42.5R. Raise another PO for the extra."
 */
export function overReceiptMessage(
  line: { description: string; unit: string },
  left: string,
  reference: string,
): string {
  const verb = toMilli(left) === 1000 ? 'is' : 'are'
  return `Only ${qtyWords(left)} ${unitFor(line.unit, left)} ${verb} left on ${reference} for ${line.description}. ${GOODS_MESSAGES.raiseAnother}`
}

// Sales & CRM, slice 1 (plan §2–§4): units, unit types and price lists. Fixed values, labels and
// limits the API and the screens share. No zod and no decimal.js here, so light chunks (the grid's
// tiles, Home) can import it.

export const UNIT_KINDS = ['plot', 'house', 'flat', 'shop', 'other'] as const
export type UnitKind = (typeof UNIT_KINDS)[number]

export const UNIT_KIND_LABELS: Readonly<Record<UnitKind, string>> = {
  plot: 'Plot',
  house: 'House',
  flat: 'Flat',
  shop: 'Shop',
  other: 'Other',
}

/** How finished a type's homes are when sold (design price-sheet.md §7.3); optional. */
export const FINISH_STATES = ['carcass', 'semi_finished', 'finished'] as const
export type FinishState = (typeof FINISH_STATES)[number]

export const FINISH_STATE_LABELS: Readonly<Record<FinishState, string>> = {
  carcass: 'Carcass',
  semi_finished: 'Semi finished',
  finished: 'Finished',
}

/**
 * Stored unit statuses. Slice 1 moves only available ⇄ not_released; the rest arrive with
 * reservations and subscriptions (slice 3), allocation (5) and handover (R4). All six exist now
 * so later slices add no enum change.
 */
export const UNIT_STATUSES = [
  'available',
  'not_released',
  'reserved',
  'subscribed',
  'allocated',
  'handed_over',
] as const
export type UnitStatus = (typeof UNIT_STATUSES)[number]

export const UNIT_STATUS_LABELS: Readonly<Record<UnitStatus, string>> = {
  available: 'Available',
  not_released: 'Not released',
  reserved: 'Reserved',
  // People say "Sold" (spec): a subscription holds it.
  subscribed: 'Sold',
  allocated: 'Allocated',
  handed_over: 'Handed over',
}

/** Status colours (DESIGN-NOTES): status words are always written beside them. */
export const UNIT_STATUS_TONES: Readonly<
  Record<UnitStatus, 'violet' | 'amber' | 'blue' | 'slate'>
> = {
  available: 'violet',
  not_released: 'slate',
  reserved: 'amber',
  subscribed: 'blue',
  allocated: 'blue',
  handed_over: 'blue',
}

/** Statuses a unit can be held back, archived or edited in (no reservation or sale). */
export const UNSOLD_UNIT_STATUSES = [
  'available',
  'not_released',
] as const satisfies readonly UnitStatus[]

/** The grid's Status chip: stored statuses grouped as people read them, plus what's worked out. */
export const UNIT_GRID_FILTERS = [
  'available',
  'reserved',
  'sold',
  'not_released',
  'blocked',
  'no_price',
] as const
export type UnitGridFilter = (typeof UNIT_GRID_FILTERS)[number]

/** The list's Status chip adds archived units. */
export const UNIT_LIST_FILTERS = [...UNIT_GRID_FILTERS, 'archived'] as const
export type UnitListFilter = (typeof UNIT_LIST_FILTERS)[number]

export const UNIT_LIST_SORTS = ['number', 'price', 'status', 'updated'] as const
export type UnitListSort = (typeof UNIT_LIST_SORTS)[number]

/** Stored price-list statuses: "waiting for approval" is the engine's pending request (plan §2). */
export const PRICE_LIST_STATUSES = ['draft', 'approved'] as const
export type PriceListStatus = (typeof PRICE_LIST_STATUSES)[number]

/** An approved list's phase, worked out from dates in Lagos, never stored (decision 0040). */
export const PRICE_LIST_PHASES = ['current', 'scheduled', 'superseded'] as const
export type PriceListPhase = (typeof PRICE_LIST_PHASES)[number]

export const PRICE_LIST_PHASE_LABELS: Readonly<Record<PriceListPhase, string>> = {
  current: 'Current',
  scheduled: 'Scheduled',
  superseded: 'Superseded',
}

/** How a list was approved: after a request, or at once with no rule. */
export const PRICE_LIST_APPROVAL_BASES = ['rule', 'no_rule'] as const
export type PriceListApprovalBasis = (typeof PRICE_LIST_APPROVAL_BASES)[number]

export const PRICE_CHARGE_BASES = ['fixed', 'percent'] as const
export type PriceChargeBasis = (typeof PRICE_CHARGE_BASES)[number]

export const PRICE_CHARGE_DUES = ['with_deposit', 'with_last_instalment'] as const
export type PriceChargeDue = (typeof PRICE_CHARGE_DUES)[number]

export const PRICE_CHARGE_DUE_LABELS: Readonly<Record<PriceChargeDue, string>> = {
  with_deposit: 'with the deposit',
  with_last_instalment: 'with the last instalment',
}

/** Schedule next phase's **Round to** choices, in naira. */
export const ROUND_TO = ['100000.00', '1000000.00'] as const
export type RoundTo = (typeof ROUND_TO)[number]

export const MAX_UNITS_PER_RUN = 500
export const MAX_TYPES = 30
export const MAX_CHARGES = 10
/** Bulk create: rows per run, and new types added inline per run. */
export const MAX_RUN_ROWS = 20
export const MAX_NEW_TYPES = 10
/** Per-unit prices on one list. */
export const MAX_UNIT_PRICES = 500
/** One grid page: a project's blocks fit without virtualising (plan risk 9). */
export const GRID_PAGE_SIZE = 300

export const UNIT_NUMBER_MAX = 12
/** 1–12 letters, digits, `-` or `/`, starting with a letter or digit: "A-14", "12/3". */
export const UNIT_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/-]{0,11}$/
export const UNIT_NOTES_MAX = 300
export const TYPE_NAME_MIN = 2
export const TYPE_NAME_MAX = 60
export const PRICE_LIST_NAME_MIN = 2
export const PRICE_LIST_NAME_MAX = 60
export const PRICE_LIST_NOTE_MAX = 300
export const CHARGE_NAME_MAX = 60
export const MAX_BEDROOMS = 20

/** The discount limit's default until an owner changes it (slice 3 uses it). */
export const DEFAULT_DISCOUNT_LIMIT_PERCENT = '5.00'

// Slice 3: reservations, subscriptions, discounts and letters (plan §2). Product configuration,
// not statutory rules: hold and offer periods are organization settings with these defaults.

/** A reservation's hold until an owner changes it (Settings → Sales). */
export const DEFAULT_HOLD_HOURS = 72
export const MIN_HOLD_HOURS = 1
export const MAX_HOLD_HOURS = 336
/** How long an offer stands (its deposit is due by then) until an owner changes it. */
export const DEFAULT_OFFER_DAYS = 7
export const MIN_OFFER_DAYS = 1
export const MAX_OFFER_DAYS = 30
/**
 * Owner decision A (9 Dec 2026): a foreign sale's rate more than this % off the organization's
 * last rate for the currency goes for approval, as a discount above the limit does.
 */
export const DEFAULT_FX_TOLERANCE_PERCENT = '5.00'
/** Owner decision B (9 Dec 2026): active holds one agent may have at once, approval holds too. */
export const DEFAULT_HOLD_LIMIT = 10
export const MIN_HOLD_LIMIT = 1
export const MAX_HOLD_LIMIT = 200
/** Undo of a released reservation or price link: this long after the release. */
export const UNDO_MINUTES = 15
export const RESERVATION_NOTE_MAX = 300
export const REASON_MIN = 3
export const REASON_MAX = 300
export const DISCOUNT_NOTE_MAX = 300

export const RESERVATION_STATUSES = ['active', 'converted', 'released', 'expired'] as const
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number]

/** Why a reservation was released: by a person (Undo-able), or its discount wasn't approved. */
export const RESERVATION_RELEASE_REASONS = ['person', 'discount_not_approved'] as const
export type ReservationReleaseReason = (typeof RESERVATION_RELEASE_REASONS)[number]

/** All six now; slice 7 moves to the last two (the guard already allows them). */
export const SUBSCRIPTION_STATUSES = [
  'offered',
  'active',
  'completed',
  'lapsed',
  'cancelled',
  'defaulted',
] as const
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]

export const SUBSCRIPTION_STATUS_LABELS: Readonly<Record<SubscriptionStatus, string>> = {
  offered: 'Offered',
  active: 'Active',
  completed: 'Completed',
  lapsed: 'Lapsed',
  cancelled: 'Cancelled',
  defaulted: 'Defaulted',
}

/** DESIGN-NOTES: the word is always written beside the colour. */
export const SUBSCRIPTION_STATUS_TONES: Readonly<
  Record<SubscriptionStatus, 'amber' | 'blue' | 'emerald' | 'slate' | 'rose'>
> = {
  offered: 'amber',
  active: 'blue',
  completed: 'emerald',
  lapsed: 'slate',
  cancelled: 'rose',
  defaulted: 'rose',
}

/** Statuses that hold the unit: one per unit at a time (partial unique index). */
export const OPEN_SUBSCRIPTION_STATUSES = [
  'offered',
  'active',
  'completed',
] as const satisfies readonly SubscriptionStatus[]

/** The list's chips: `overdue` is worked out from money; `ended` is lapsed, cancelled, defaulted. */
export const SUBSCRIPTION_CHIPS = [
  'offered',
  'active',
  'overdue',
  'completed',
  'ended',
  // Slice 6: worked out on read (decision 0049), the same rule as Home's queue.
  'ready_to_allocate',
  // Slice 7 (payments slice 5): ended sales with part of their refund still to pay, Finance's
  // queue as a list (the web shows it with Finance view and `finance`).
  'refund_due',
] as const
export type SubscriptionChip = (typeof SUBSCRIPTION_CHIPS)[number]
export const SUBSCRIPTION_SORTS = ['subscribed', 'buyer', 'price'] as const

export const DISCOUNT_REASONS = [
  'outright_payment',
  'early_bird',
  'repeat_buyer',
  'staff',
  'other',
] as const
export type DiscountReason = (typeof DISCOUNT_REASONS)[number]

export const DISCOUNT_REASON_LABELS: Readonly<Record<DiscountReason, string>> = {
  outright_payment: 'Outright payment',
  early_bird: 'Early bird',
  repeat_buyer: 'Repeat buyer',
  staff: 'Staff',
  other: 'Other',
}

/**
 * How a discount came to apply: none; within the limit (at once); approved through
 * `sales.discount.approve`; or above the limit with no approval rule for it (the engine ran it at
 * once because an owner deleted the default rule).
 */
export const DISCOUNT_BASES = ['none', 'within_limit', 'approved', 'no_rule'] as const
export type DiscountBasis = (typeof DISCOUNT_BASES)[number]

/** Where a typed FX rate came from (no rates table yet: plan question 4). */
export const FX_RATE_SOURCES = ['cbn_official', 'bank', 'manual'] as const
export type FxRateSource = (typeof FX_RATE_SOURCES)[number]

export const FX_RATE_SOURCE_LABELS: Readonly<Record<FxRateSource, string>> = {
  cbn_official: 'CBN',
  bank: 'Bank',
  manual: 'Manual',
}

export const SALES_DOCUMENT_KINDS = ['letter_of_offer', 'allocation_letter'] as const
export type SalesDocumentKind = (typeof SALES_DOCUMENT_KINDS)[number]

export const SALES_DOCUMENT_STATUSES = ['issued', 'superseded', 'void'] as const
export type SalesDocumentStatus = (typeof SALES_DOCUMENT_STATUSES)[number]

export const SALES_DOCUMENT_VOID_REASONS = ['lapsed', 'ended'] as const
export type SalesDocumentVoidReason = (typeof SALES_DOCUMENT_VOID_REASONS)[number]

/** One project's letter terms: plain text the project's lawyers keep. */
export const LETTER_TERMS_MAX = 20_000
export const LETTER_TERMS_PLACEHOLDER = 'These terms are a placeholder for your lawyers to replace.'

/** "SUB-0142": a subscription's reference, per organization. */
export function subscriptionRef(n: number): string {
  return `SUB-${String(n).padStart(4, '0')}`
}

const SUBSCRIPTION_REFERENCE = /^\s*(?:sub(?:scription)?\s*[-#]?\s*|#\s*)?0*(\d{1,9})\s*$/i

/** "SUB-0044", "sub 44", "SUB44" and "44" → 44; anything else → null (as parseParcelReference). */
export function parseSubscriptionRef(q: string): number | null {
  const m = SUBSCRIPTION_REFERENCE.exec(q)
  if (!m?.[1]) return null
  const n = Number(m[1])
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** "LO-0031": a letter of offer's number, the same across its versions. */
export function letterRef(n: number): string {
  return `LO-${String(n).padStart(4, '0')}`
}

// Slice 6 (plan §2, decision 0049): allocation. An allocation is a record that a sold unit is this
// buyer's; the unit's `allocated` status follows it. Readiness is worked out on read.

/** "AL-0031": an allocation letter's number, the same across its versions. */
export function allocationRef(n: number): string {
  return `AL-${String(n).padStart(4, '0')}`
}

/** `letter`: issued in Vento with its AL letter; `import`: recorded from a sales register. */
export const ALLOCATION_SOURCES = ['letter', 'import'] as const
export type AllocationSource = (typeof ALLOCATION_SOURCES)[number]

/** How slice 7 ends an allocation (cancel or default); unused before then. */
export const ALLOCATION_END_REASONS = ['cancelled', 'defaulted'] as const
export type AllocationEndReason = (typeof ALLOCATION_END_REASONS)[number]

// Slice 7 (plan §2, decision 0051): ending a sale. Cancel from offered or active; mark as
// defaulted only from active while something is overdue. One ending per sale, never changed.

/** How a sale ends; also the subscription status it ends in. */
export const END_KINDS = ['cancelled', 'defaulted'] as const
export type EndKind = (typeof END_KINDS)[number]

export const END_REASONS = ['buyer_asked', 'offer_withdrawn', 'missed_payments', 'other'] as const
export type EndReason = (typeof END_REASONS)[number]

/** The reasons each kind offers, in the sheet's order. */
export const END_REASONS_BY_KIND: Readonly<Record<EndKind, readonly EndReason[]>> = {
  cancelled: ['buyer_asked', 'offer_withdrawn', 'other'],
  defaulted: ['missed_payments', 'other'],
}

export const END_REASON_LABELS: Readonly<Record<EndReason, string>> = {
  buyer_asked: 'Buyer asked to cancel',
  offer_withdrawn: 'Offer withdrawn',
  missed_payments: 'Missed payments',
  other: 'Other',
}

export const END_KIND_LABELS: Readonly<Record<EndKind, string>> = {
  cancelled: 'Cancelled',
  defaulted: 'Defaulted',
}

/** The ending's **Why?**: 3–500 characters, shown to approvers and kept for good. */
export const END_NOTE_MIN = 3
export const END_NOTE_MAX = 500

/** Settings → Sales: allocation letters from this whole % of cleared money paid. */
export const DEFAULT_ALLOCATION_THRESHOLD_PERCENT = 50
export const MIN_ALLOCATION_THRESHOLD_PERCENT = 1
export const MAX_ALLOCATION_THRESHOLD_PERCENT = 100

/**
 * Why a sale isn't ready for allocation, in the order they're checked and shown (plan §2): the
 * first that holds is the one reason given.
 */
export const ALLOCATION_NOT_READY_REASONS = [
  'not_sold',
  'allocated',
  'below_threshold',
  'held_cash',
  'kyc',
  'overdue',
  'blocked',
  'terms_placeholder',
  'closed',
] as const
export type AllocationNotReadyReason = (typeof ALLOCATION_NOT_READY_REASONS)[number]

/** Where a sale stands on allocation (the detail's header and Documents card). */
export const ALLOCATION_STATES = ['allocated', 'ready', 'not_ready', 'not_applicable'] as const
export type AllocationState = (typeof ALLOCATION_STATES)[number]

/** Signed contract versions one subscription may have (service cap; the DB checks 1–20). */
export const SALES_CONTRACT_VERSIONS_MAX = 20

/** Versions one allocation letter may have (service cap; the DB checks it too). */
export const ALLOCATION_LETTER_VERSIONS_MAX = 20

/** Slice 7: what came of a call with the buyer (plan §2). */
export const CALL_OUTCOMES = ['reached', 'no_answer', 'promised_to_pay', 'disputes'] as const
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

/** The Log call sheet's four choices and the history's words. */
export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  reached: 'Reached',
  no_answer: 'No answer',
  promised_to_pay: 'Promised to pay',
  disputes: 'Disputes the amount',
}

/** A promise is at most this many days ahead (question 10): it can't silence reminders for months. */
export const PROMISE_MAX_DAYS = 30
export const CALL_NOTE_MAX = 500
/** The *Calls and reminders* card shows the newest this many. */
export const CONTACT_HISTORY_MAX = 10

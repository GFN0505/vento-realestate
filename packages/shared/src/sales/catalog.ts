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

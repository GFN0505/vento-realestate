import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { auditActor, auditFieldChange } from '../audit/schema'
import { money } from '../common/money'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { ENCUMBRANCE_TYPES } from '../land/encumbrance'
import { areaName } from '../projects/schema'
import {
  CHARGE_NAME_MAX,
  FINISH_STATES,
  GRID_PAGE_SIZE,
  MAX_ALLOCATION_THRESHOLD_PERCENT,
  MAX_BEDROOMS,
  MAX_CHARGES,
  MAX_HOLD_HOURS,
  MAX_HOLD_LIMIT,
  MAX_NEW_TYPES,
  MAX_OFFER_DAYS,
  MAX_RUN_ROWS,
  MAX_TYPES,
  MAX_UNIT_PRICES,
  MAX_UNITS_PER_RUN,
  MIN_ALLOCATION_THRESHOLD_PERCENT,
  MIN_HOLD_HOURS,
  MIN_HOLD_LIMIT,
  MIN_OFFER_DAYS,
  PRICE_CHARGE_BASES,
  PRICE_CHARGE_DUES,
  PRICE_LIST_APPROVAL_BASES,
  PRICE_LIST_NAME_MAX,
  PRICE_LIST_NAME_MIN,
  PRICE_LIST_NOTE_MAX,
  PRICE_LIST_PHASES,
  PRICE_LIST_STATUSES,
  SUBSCRIPTION_STATUSES,
  TYPE_NAME_MAX,
  TYPE_NAME_MIN,
  UNIT_GRID_FILTERS,
  UNIT_KINDS,
  UNIT_LIST_FILTERS,
  UNIT_LIST_SORTS,
  UNIT_NOTES_MAX,
  UNIT_NUMBER_MAX,
  UNIT_NUMBER_PATTERN,
  UNIT_STATUSES,
} from './catalog'
import { overduePanelRow, overdueTotals, promiseDueRow } from './overdue-schema'
import { reservationView } from './reservations-schema'

// Sales slice 1 (plan §4). Inputs are strict and their messages are the forms'. Money is 2-dp
// text in NGN; sizes are m² with 2 decimals; dates are Lagos calendar days.

export const unitKind = z.enum(UNIT_KINDS, { message: 'Choose a kind' })
export const unitStatus = z.enum(UNIT_STATUSES)
export const unitGridFilter = z.enum(UNIT_GRID_FILTERS)
export const unitListFilter = z.enum(UNIT_LIST_FILTERS)
export const priceListStatus = z.enum(PRICE_LIST_STATUSES)
export const priceListPhase = z.enum(PRICE_LIST_PHASES)
export const priceListApprovalBasis = z.enum(PRICE_LIST_APPROVAL_BASES)
export const priceChargeBasis = z.enum(PRICE_CHARGE_BASES, { message: 'Choose ₦ or %' })
export const priceChargeDue = z.enum(PRICE_CHARGE_DUES, { message: 'Choose when it is due' })

const noHidden = (v: string) => !hasHiddenCharacters(v)

const line = (min: number, max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(min, { message: empty })
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

/** Optional free text: blank becomes null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

const distinct = <T>(values: readonly T[], key: (v: T) => string = String) =>
  new Set(values.map(key)).size === values.length

const expectedVersion = z.number().int().min(1)

// numeric(10,2): up to 8 digits before the point.
const SIZE_PATTERN = /^\d{1,8}(\.\d{1,2})?$/

/** m² as 2-dp text, above 0: "180" → "180.00". */
export const sizeSqm = z
  .string()
  .trim()
  .regex(SIZE_PATTERN, { message: 'Enter a size in m², like 180 or 142.5' })
  .transform((v) => {
    const [whole = '0', fraction = ''] = v.split('.')
    return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(2, '0')}`
  })
  .refine((v) => v !== '0.00', { message: 'Enter a size above 0' })

/** A unit number as typed: the server upper-cases it ("a-14" → "A-14"). */
export const unitNumber = z
  .string()
  .trim()
  .min(1, { message: 'Enter a unit number, like A-14' })
  .max(UNIT_NUMBER_MAX, { message: `Use ${UNIT_NUMBER_MAX} characters or fewer` })
  .regex(UNIT_NUMBER_PATTERN, { message: 'Use letters, digits, - or /, like A-14' })

export const typeName = line(TYPE_NAME_MIN, TYPE_NAME_MAX, 'Name the type, like 3-bed terrace')

const bedrooms = z
  .number({ message: 'Enter a number of bedrooms' })
  .int({ message: 'Enter a whole number' })
  .min(0, { message: 'Enter 0 or more' })
  .max(MAX_BEDROOMS, { message: `Enter ${MAX_BEDROOMS} or fewer` })

/** A price on a list: above ₦0. */
export const listPriceInput = money.refine((v) => v !== '0.00', {
  message: 'Enter a price above 0',
})

// numeric(7,4) for a charge's percent; numeric(5,2) for the discount limit.
const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,4})?$/
const percent = z
  .string()
  .trim()
  .regex(PERCENT_PATTERN, { message: 'Enter a percentage, like 5 or 2.5' })
  .transform((v) => {
    const [whole = '0', fraction = ''] = v.split('.')
    return { whole: Number(whole), fraction }
  })

/** 0 < p ≤ 100, as numeric(7,4) text: "5" → "5.0000". */
export const chargePercent = percent
  .refine((p) => p.whole < 100 || (p.whole === 100 && /^0*$/.test(p.fraction)), {
    message: 'Enter 100% or less',
  })
  .refine((p) => p.whole > 0 || /[1-9]/.test(p.fraction), { message: 'Enter a percentage above 0' })
  .transform((p) => `${p.whole}.${p.fraction.padEnd(4, '0')}`)

/** 0 ≤ p ≤ 100 with at most 2 decimals, as numeric(5,2) text: "5" → "5.00". */
export const discountLimitPercent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, { message: 'Enter a percentage, like 5 or 7.5' })
  .transform((v) => {
    const [whole = '0', fraction = ''] = v.split('.')
    return { whole: Number(whole), fraction }
  })
  .refine((p) => p.whole < 100 || (p.whole === 100 && /^0*$/.test(p.fraction)), {
    message: 'Enter 100% or less',
  })
  .transform((p) => `${p.whole}.${p.fraction.padEnd(2, '0')}`)

// Unit types ---------------------------------------------------------------------------------

/** "Not stated" is null. */
export const finishState = z.enum(FINISH_STATES, { message: 'Choose a finish' })

export const createUnitTypeInput = z.strictObject({
  projectId: id,
  name: typeName,
  kind: unitKind,
  bedrooms: bedrooms.nullish(),
  sizeSqm,
  finishState: finishState.nullish(),
})
export type CreateUnitTypeInput = z.input<typeof createUnitTypeInput>

export const updateUnitTypeInput = z.strictObject({
  id,
  name: typeName.optional(),
  kind: unitKind.optional(),
  bedrooms: bedrooms.nullish(),
  sizeSqm: sizeSqm.optional(),
  finishState: finishState.nullish(),
})
export type UpdateUnitTypeInput = z.input<typeof updateUnitTypeInput>

export const listUnitTypesInput = z.strictObject({
  projectId: id,
  page: paginationInput.shape.page,
  pageSize: z.coerce.number().int().min(1).max(MAX_TYPES).default(MAX_TYPES),
})

// Bulk create ---------------------------------------------------------------------------------

/** A type added inline while adding units, named by `key` in the rows. */
export const newUnitTypeInput = z.strictObject({
  key: z.string().trim().min(1).max(20),
  name: typeName,
  kind: unitKind,
  bedrooms: bedrooms.nullish(),
  sizeSqm,
  finishState: finishState.nullish(),
})

export const unitRunRow = z
  .strictObject({
    /** One of the project's areas by name (any case), or a new one created with the units. */
    blockName: areaName.nullish(),
    from: unitNumber,
    to: unitNumber.nullish(),
    typeId: id.nullish(),
    newTypeKey: z.string().trim().min(1).max(20).nullish(),
    /** Defaults to the type's size. */
    sizeSqm: sizeSqm.nullish(),
  })
  .refine((r) => Boolean(r.typeId) !== Boolean(r.newTypeKey), {
    path: ['typeId'],
    message: 'Choose a type',
  })

export const unitRunInput = z
  .strictObject({
    projectId: id,
    rows: z
      .array(unitRunRow)
      .min(1, { message: 'Add at least one row' })
      .max(MAX_RUN_ROWS, { message: `Add up to ${MAX_RUN_ROWS} rows at a time` }),
    newTypes: z
      .array(newUnitTypeInput)
      .max(MAX_NEW_TYPES, { message: `Add up to ${MAX_NEW_TYPES} new types at a time` })
      .default([]),
  })
  .refine((v) => distinct(v.newTypes, (t) => t.key), {
    path: ['newTypes'],
    message: 'Each new type needs its own key',
  })
  .refine((v) => distinct(v.newTypes, (t) => t.name.toLowerCase()), {
    path: ['newTypes'],
    message: 'Name each new type once',
  })
  .refine(
    (v) => v.rows.every((r) => !r.newTypeKey || v.newTypes.some((t) => t.key === r.newTypeKey)),
    { path: ['rows'], message: 'Choose a type' },
  )
export type UnitRunInput = z.input<typeof unitRunInput>

// Units ---------------------------------------------------------------------------------------

export const unitGridInput = z.strictObject({
  projectId: id,
  typeId: id.optional(),
  status: unitGridFilter.optional(),
  page: paginationInput.shape.page,
  pageSize: z.coerce.number().int().min(1).max(GRID_PAGE_SIZE).default(GRID_PAGE_SIZE),
})

export const listUnitsInput = paginationInput.extend({
  projectId: id.optional(),
  /** The location filter (decision 0014), intersected with the viewer's companies. */
  entityId: id.optional(),
  /** Part of a unit number, any case ("a-1" finds A-10 … A-19). */
  q: z.string().trim().max(40).optional(),
  typeId: id.optional(),
  status: unitListFilter.optional(),
  sort: z.enum(UNIT_LIST_SORTS).default('number'),
  dir: z.enum(['asc', 'desc']).default('asc'),
})

export const updateUnitInput = z.strictObject({
  id,
  expectedVersion,
  number: unitNumber.optional(),
  /** null takes the unit out of its block. */
  blockName: areaName.nullish(),
  typeId: id.optional(),
  sizeSqm: sizeSqm.optional(),
  notes: optionalText(UNIT_NOTES_MAX),
})
export type UpdateUnitInput = z.input<typeof updateUnitInput>

export const setReleasedInput = z.strictObject({
  ids: z
    .array(id)
    .min(1, { message: 'Choose at least one unit' })
    .max(MAX_UNITS_PER_RUN, { message: `Choose up to ${MAX_UNITS_PER_RUN} units at a time` })
    .refine((v) => distinct(v), { message: 'Choose each unit once' }),
  released: z.boolean(),
})

export const unitActivityInput = paginationInput.extend({ id })

// Price lists ---------------------------------------------------------------------------------

export const priceChargeInput = z
  .strictObject({
    name: line(1, CHARGE_NAME_MAX, 'Name the charge, like Legal fee'),
    basis: priceChargeBasis,
    amount: listPriceInput.nullish(),
    percent: chargePercent.nullish(),
    due: priceChargeDue,
  })
  .refine((c) => c.basis !== 'fixed' || (c.amount != null && c.percent == null), {
    path: ['amount'],
    message: 'Enter an amount',
  })
  .refine((c) => c.basis !== 'percent' || (c.percent != null && c.amount == null), {
    path: ['percent'],
    message: 'Enter a percentage',
  })
export type PriceChargeInput = z.input<typeof priceChargeInput>

const priceListFields = {
  name: line(PRICE_LIST_NAME_MIN, PRICE_LIST_NAME_MAX, 'Name the list, like Phase 3 prices'),
  /** Today or later in Lagos: the server checks (BAD_REQUEST `past_date`). */
  effectiveFrom: isoDate,
  note: optionalText(PRICE_LIST_NOTE_MAX),
  prices: z
    .array(z.strictObject({ typeId: id, price: listPriceInput }))
    .max(MAX_TYPES)
    .refine((v) => distinct(v, (p) => p.typeId), { message: 'Price each type once' })
    .default([]),
  unitPrices: z
    .array(z.strictObject({ unitId: id, price: listPriceInput }))
    .max(MAX_UNIT_PRICES, { message: `Add up to ${MAX_UNIT_PRICES} unit prices` })
    .refine((v) => distinct(v, (p) => p.unitId), { message: 'Price each unit once' })
    .default([]),
  charges: z
    .array(priceChargeInput)
    .max(MAX_CHARGES, { message: `Add up to ${MAX_CHARGES} charges` })
    .default([]),
}

export const createPriceListInput = z.strictObject({ projectId: id, ...priceListFields })
export type CreatePriceListInput = z.input<typeof createPriceListInput>

/** A draft not waiting: everything replaced, prices and charges included. */
export const updatePriceListInput = z.strictObject({ id, expectedVersion, ...priceListFields })
export type UpdatePriceListInput = z.input<typeof updatePriceListInput>

export const sendPriceListInput = z.strictObject({
  id,
  expectedVersion,
  reason: approvalReason.optional(),
})

export const listPriceListsInput = z.strictObject({
  projectId: id,
  page: paginationInput.shape.page,
  pageSize: paginationInput.shape.pageSize,
})

// Settings and Home ---------------------------------------------------------------------------

const thresholdMessage = `Enter a whole number from ${MIN_ALLOCATION_THRESHOLD_PERCENT} to ${MAX_ALLOCATION_THRESHOLD_PERCENT}`
export const allocationThresholdPercent = z
  .number({ message: thresholdMessage })
  .int({ message: thresholdMessage })
  .min(MIN_ALLOCATION_THRESHOLD_PERCENT, { message: thresholdMessage })
  .max(MAX_ALLOCATION_THRESHOLD_PERCENT, { message: thresholdMessage })

export const updateSalesSettingsInput = z.strictObject({
  expectedVersion: z.number().int().min(0),
  discountLimitPercent,
  /** Slice 3: how long a reservation holds a unit; left out = unchanged. */
  holdHours: z
    .number()
    .int({ message: 'Enter whole hours' })
    .min(MIN_HOLD_HOURS, { message: `Enter ${MIN_HOLD_HOURS} hour or more` })
    .max(MAX_HOLD_HOURS, { message: `Enter ${MAX_HOLD_HOURS} hours (14 days) or fewer` })
    .optional(),
  /** Slice 3: how long an offer stands (the deposit is due by then); left out = unchanged. */
  offerDays: z
    .number()
    .int({ message: 'Enter whole days' })
    .min(MIN_OFFER_DAYS, { message: `Enter ${MIN_OFFER_DAYS} day or more` })
    .max(MAX_OFFER_DAYS, { message: `Enter ${MAX_OFFER_DAYS} days or fewer` })
    .optional(),
  /** Decision A: a rate this % off the last one goes for approval; left out = unchanged. */
  fxTolerancePercent: discountLimitPercent.optional(),
  /** Decision B: active holds per agent; left out = unchanged. */
  holdLimit: z
    .number()
    .int({ message: 'Enter a whole number' })
    .min(MIN_HOLD_LIMIT, { message: `Enter ${MIN_HOLD_LIMIT} or more` })
    .max(MAX_HOLD_LIMIT, { message: `Enter ${MAX_HOLD_LIMIT} or fewer` })
    .optional(),
  /** The finish a new unit type starts with; null = "Not stated"; left out = unchanged. */
  defaultFinishState: finishState.nullable().optional(),
  /** Slice 6: allocation letters from this whole % of cleared money paid; left out = unchanged. */
  allocationThresholdPercent: allocationThresholdPercent.optional(),
})

export const salesHomeInput = z.strictObject({
  entityId: id.optional(),
  /** The project filter: outside scope gives empty parts, never an error. */
  projectId: id.optional(),
})

// Outputs -------------------------------------------------------------------------------------

const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)
/** A sum of prices (Home, a run's value): it may pass numeric(14,2)'s ₦1tn. */
const totalText = z.string().regex(/^\d{1,18}\.\d{2}$/)
const sizeText = z.string().regex(/^\d{1,8}\.\d{2}$/)
const percentStored = z.string().regex(/^\d{1,3}\.\d{4}$/)
const named = z.object({ id, name: z.string() })
const count = z.number().int().min(0)

export const unitType = z.object({
  id,
  name: z.string(),
  kind: unitKind,
  bedrooms: z.number().int().nullable(),
  sizeSqm: sizeText,
  finishState: finishState.nullable(),
  /** Live units of this type. */
  unitCount: count,
})
export type UnitType = z.infer<typeof unitType>

/** Where a list price came from: the unit's own price, its type's, or none ("No price"). */
export const priceSource = z.enum(['unit', 'type'])

/** Land's rule read now (decision 0027): the most serious block on the project's parcels. */
export const unitBlock = z.object({
  encumbranceType: z.enum(ENCUMBRANCE_TYPES),
  /** Null when the parcel is in a company the viewer can't see: the type only. */
  parcelId: id.nullable(),
  parcelName: z.string().nullable(),
  reference: z.string().nullable(),
})
export type UnitBlock = z.infer<typeof unitBlock>

export const unitCounts = z.object({
  total: count,
  available: count,
  reserved: count,
  /** Subscribed, allocated or handed over. */
  sold: count,
  notReleased: count,
  /** Available units on blocked land. */
  blocked: count,
  /** Available units without a price on the current list. */
  noPrice: count,
})
export type UnitCounts = z.infer<typeof unitCounts>

export const currentListRef = z.object({ id, name: z.string(), effectiveFrom: isoDate })

export const unitTile = z.object({
  id,
  number: z.string(),
  areaId: id.nullable(),
  typeId: id,
  status: unitStatus,
  listPrice: moneyText.nullable(),
  priceSource: priceSource.nullable(),
})
export type UnitTile = z.infer<typeof unitTile>

export const projectReadOnly = z.enum(['archived', 'entity_archived']).nullable()

export const unitGrid = paginated(unitTile).extend({
  project: z.object({
    id,
    name: z.string(),
    /** Its company: the price sheet's combined section is that company's. */
    entityId: id,
    entityName: z.string(),
    readOnly: projectReadOnly,
  }),
  types: z.array(unitType.omit({ unitCount: true })),
  areas: z.array(named),
  /** The whole project's units, whatever the filters. */
  counts: unitCounts,
  currentList: currentListRef.nullable(),
  /** Once per project: a tile is blocked when it's available and this is set. */
  block: unitBlock.nullable(),
  /** Land is available and the project has no parcel ("Link the land … before selling"). */
  needsParcel: z.boolean(),
  can: z.object({ create: z.boolean(), edit: z.boolean(), delete: z.boolean() }),
})
export type UnitGrid = z.infer<typeof unitGrid>

export const unitRow = z.object({
  id,
  number: z.string(),
  project: named,
  area: named.nullable(),
  type: named,
  sizeSqm: sizeText,
  status: unitStatus,
  listPrice: moneyText.nullable(),
  blocked: z.boolean(),
  archivedAt: z.iso.datetime().nullable(),
})
export type UnitRow = z.infer<typeof unitRow>

export const unitList = paginated(unitRow).extend({ counts: unitCounts })
export type UnitList = z.infer<typeof unitList>

export const priceHistoryEntry = z.object({
  listId: id,
  name: z.string(),
  effectiveFrom: isoDate,
  phase: priceListPhase,
  price: moneyText.nullable(),
  source: priceSource.nullable(),
})

export const unitDetail = unitRow.extend({
  notes: z.string().nullable(),
  version: z.number().int().min(1),
  createdAt: z.iso.datetime(),
  createdBy: z.object({ name: z.string() }),
  priceSource: priceSource.nullable(),
  /** Every approved list of the project, newest date first. */
  priceHistory: z.array(priceHistoryEntry),
  block: unitBlock.nullable(),
  needsParcel: z.boolean(),
  currentList: currentListRef.nullable(),
  can: z.object({
    edit: z.boolean(),
    release: z.boolean(),
    holdBack: z.boolean(),
    archive: z.boolean(),
    restore: z.boolean(),
  }),
  /** Why Hold back or Archive is refused, shown in place. */
  refusals: z.object({ holdBack: z.string().optional(), archive: z.string().optional() }),
  readOnly: z.enum(['archived', 'project_archived', 'entity_archived']).nullable(),
  /** Slice 3: the unit's active hold, with what this member may do to it; null when none. */
  hold: reservationView.nullable(),
  /** Slice 3: the unit's open subscription (offered, active or completed), when in the member's scope. */
  sale: z
    .object({
      id,
      number: z.string(),
      status: z.enum(SUBSCRIPTION_STATUSES),
      buyerName: z.string(),
    })
    .nullable(),
})
export type UnitDetail = z.infer<typeof unitDetail>

export const unitRunPreview = z.object({
  items: z.array(
    z.object({
      number: z.string(),
      blockName: z.string().nullable(),
      typeName: z.string(),
      sizeSqm: sizeText,
      listPrice: moneyText.nullable(),
      result: z.enum(['new', 'exists']),
    }),
  ),
  newCount: count,
  existsCount: count,
  /** Σ m² of the new units. */
  totalSqm: totalText,
  /** Σ current list prices of the new units that have one. */
  totalValue: totalText,
  /** Blocks the run would add to the project ("New block: Block D"). */
  newBlocks: z.array(z.string()),
})
export type UnitRunPreview = z.infer<typeof unitRunPreview>

export const unitRunCreated = z.object({
  created: count,
  /** Numbers that already existed (any case), left as they were. */
  skipped: z.array(z.string()),
  /** The project's live units now ("Units 60"). */
  projectUnits: count,
})

export const setReleasedOutput = z.object({
  changed: z.array(id),
  unchanged: z.array(id),
  refused: z.array(z.object({ id, number: z.string(), reason: z.string() })),
})
export type SetReleasedOutput = z.infer<typeof setReleasedOutput>

export const salesTimelineEvent = z.object({
  id,
  at: z.iso.datetime(),
  actor: auditActor,
  action: z.string(),
  what: z.string(),
  changes: z.array(auditFieldChange),
})
export type SalesTimelineEvent = z.infer<typeof salesTimelineEvent>

export const priceCharge = z.object({
  position: z.number().int().min(1),
  name: z.string(),
  basis: priceChargeBasis,
  amount: moneyText.nullable(),
  percent: percentStored.nullable(),
  due: priceChargeDue,
})
export type PriceCharge = z.infer<typeof priceCharge>

/** A draft waiting for approval: who decides it now ("Finance", or one or two names). */
export const priceListWaiting = z.object({
  requestId: id,
  waitingFor: z.string(),
  isOwn: z.boolean(),
})

/** The last request on a draft ended without approval; the comment shows on the draft. */
export const priceListDecision = z.object({
  outcome: z.enum(['rejected', 'expired', 'cancelled']),
  by: z.string().nullable(),
  comment: z.string().nullable(),
  at: z.iso.datetime(),
})

export const priceListRow = z.object({
  id,
  name: z.string(),
  status: priceListStatus,
  phase: priceListPhase.nullable(),
  effectiveFrom: isoDate,
  waiting: priceListWaiting.nullable(),
  lastDecision: priceListDecision.nullable(),
  approvedAt: z.iso.datetime().nullable(),
})
export type PriceListRow = z.infer<typeof priceListRow>

export const priceListDetail = priceListRow.extend({
  projectId: id,
  note: z.string().nullable(),
  version: z.number().int().min(1),
  prices: z.array(
    z.object({
      type: z.object({ id, name: z.string(), unitCount: count }),
      price: moneyText.nullable(),
      /** The type's price on the current list, for the change. */
      currentPrice: moneyText.nullable(),
      /** "+8.2%", "new", or null without a price here. */
      changePercent: z.string().nullable(),
    }),
  ),
  unitPrices: z.array(
    z.object({
      unit: z.object({ id, number: z.string() }),
      price: moneyText,
      /** Its type's price on this list. */
      typePrice: moneyText.nullable(),
    }),
  ),
  charges: z.array(priceCharge),
  /** Types without a price here: "4-bed terrace has no price. Its units can't be sold under this list." */
  missingTypes: z.array(z.object({ id, name: z.string(), message: z.string() })),
  approvalBasis: priceListApprovalBasis.nullable(),
  approvedBy: z.array(z.object({ name: z.string(), position: z.number().int() })),
  /** Available units the list would price once current. */
  repricesAvailable: count,
  can: z.object({ edit: z.boolean(), send: z.boolean(), delete: z.boolean() }),
})
export type PriceListDetail = z.infer<typeof priceListDetail>

export const priceListSendOutput = z.object({
  outcome: z.enum(['approved', 'waiting']),
  list: priceListDetail,
  /** "Phase 3 prices approved" or "Sent to Aisha Bello for approval". */
  notice: z.string(),
})
export type PriceListSendOutput = z.infer<typeof priceListSendOutput>

export const priceOverview = z.object({
  /** The latest superseded list, the current one, each scheduled one, then the draft. */
  columns: z.array(
    z.object({
      id,
      name: z.string(),
      phase: z.union([priceListPhase, z.literal('draft')]),
      effectiveFrom: isoDate,
      waiting: priceListWaiting.nullable(),
      lastDecision: priceListDecision.nullable(),
      charges: z.array(priceCharge),
    }),
  ),
  /** One per type: its price in each column, and the change on the last column. */
  rows: z.array(
    z.object({
      type: named,
      unitCount: count,
      prices: z.array(moneyText.nullable()),
      change: z.string().nullable(),
    }),
  ),
  unitPrices: z.array(
    z.object({ unit: z.object({ id, number: z.string() }), prices: z.array(moneyText.nullable()) }),
  ),
})
export type PriceOverview = z.infer<typeof priceOverview>

export const salesSettings = z.object({
  discountLimitPercent: z.string().regex(/^\d{1,3}\.\d{2}$/),
  holdHours: z.number().int(),
  offerDays: z.number().int(),
  fxTolerancePercent: z.string().regex(/^\d{1,3}\.\d{2}$/),
  holdLimit: z.number().int(),
  /** The finish a new unit type starts with; null = "Not stated". */
  defaultFinishState: finishState.nullable(),
  /** Slice 6: compared with cleared % paid (held cash left out). */
  allocationThresholdPercent: z.number().int().min(1).max(100),
  /** 0 until the first save (the defaults). */
  version: z.number().int().min(0),
  /** Settings edit with every company: Owner and Admin by default. */
  can: z.object({ edit: z.boolean() }),
})
export type SalesSettings = z.infer<typeof salesSettings>

export const salesHome = z.object({
  /** Available, not archived and not blocked; valued at current list prices (question 7). */
  unitsAvailable: z.object({
    count,
    value: totalText,
    /** Of `count`, those without a price. */
    unpriced: count,
    /** The three projects with the most. */
    byProject: z.array(z.object({ id, name: z.string(), count, value: totalText })),
  }),
  /** Per project (up to 8, most units first); `more` beyond them. */
  availability: z.array(
    z.object({
      projectId: id,
      name: z.string(),
      available: count,
      reserved: count,
      sold: count,
      notReleased: count,
      blocked: count,
      total: count,
    }),
  ),
  more: count,
  /** Slice 3 tile 1: activated this month (Lagos), valued at contract prices in naira. */
  soldThisMonth: z.object({ count, value: totalText }),
  /** Slice 3 tile 3: offers not yet active; those waiting for the deposit and those for KYC. */
  offersWaiting: z.object({ count, forDeposit: count, forKyc: count }),
  /** Slice 3 MD tile *Sales booked*: activated this year (Lagos) in naira, and units sold of all. */
  booked: z.object({ valueThisYear: totalText, unitsSold: count, unitsTotal: count }),
  /**
   * Slice 4: the Home queue. Applications waiting for review, oldest first (up to 5), and how many
   * more; empty while `sales.applications` is unavailable.
   */
  queue: z.object({
    applications: z.array(
      z.object({
        id,
        /** "APP-0031". */
        number: z.string(),
        applicantName: z.string(),
        projectName: z.string(),
        submittedAt: z.iso.datetime(),
      }),
    ),
    more: count,
    /**
     * Slice 6: sales ready for allocation in scope, oldest activation first (up to 5), and how many
     * more; only for Sales edit.
     */
    allocations: z.array(
      z.object({
        subscriptionId: id,
        /** "SUB-0142". */
        number: z.string(),
        unitNumber: z.string(),
        projectName: z.string(),
        buyerName: z.string(),
        /** Cleared % paid (held cash left out), as the rule compares it. */
        percentPaid: z.number().int().min(0).max(100),
      }),
    ),
    allocationsMore: count,
    /**
     * Slice 7: active sales still overdue whose promise to pay is today (Lagos), oldest overdue
     * first (up to 5); only for someone who can log a call (Sales create or edit).
     */
    promises: z.array(promiseDueRow),
    promisesMore: count,
  }),
  /**
   * Slice 7: the *Overdue* tile (Sales and MD), the same figures as the Overdue buyers header over
   * the same filters.
   */
  overdue: overdueTotals,
  /** Slice 7: the *Overdue buyers* panel, oldest first (up to 5); `overdue.sales` counts all. */
  overduePanel: z.array(overduePanelRow),
})
export type SalesHome = z.infer<typeof salesHome>

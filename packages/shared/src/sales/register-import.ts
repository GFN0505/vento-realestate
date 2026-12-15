import type { Currency } from '../common/schemas'
import type { ContactKind } from '../contacts/catalog'
import type { ImportProblem, ImportRowStatus } from '../import/schema'
import type { DepositInput } from '../payments/schedule-schema'
import type { FxRateSource, UnitKind, UnitStatus } from './catalog'

// The sales register import (Sales slice 5 plan §2, §4; decision 0033): one sheet per project,
// one row per unit, the buyer columns filled for units already sold. Fields, the headings people
// use, and the bounds on what a row may carry. There is deliberately no ID, BVN or NIN field
// (question 5, decision 0041): such a column can't be mapped, and unmapped columns never leave
// the browser.

export const REGISTER_FIELDS = [
  // Unit
  'unitNumber',
  'block',
  'unitType',
  'sizeSqm',
  // Buyer
  'buyerName',
  'phone',
  'email',
  'country',
  'rcNumber',
  // Sale
  'contractPrice',
  'currency',
  'fxRate',
  'fxRateSource',
  'fxRateDate',
  'subscribedOn',
  'plan',
  'deposit',
  'months',
  'firstDueOn',
  'allocatedOn',
  // Paid to date
  'paidToDate',
  'paidAsAt',
] as const
export type RegisterField = (typeof REGISTER_FIELDS)[number]

export const REGISTER_FIELD_GROUPS = ['unit', 'buyer', 'sale', 'paid'] as const
export type RegisterFieldGroup = (typeof REGISTER_FIELD_GROUPS)[number]

export const REGISTER_FIELD_GROUP: Readonly<Record<RegisterField, RegisterFieldGroup>> = {
  unitNumber: 'unit',
  block: 'unit',
  unitType: 'unit',
  sizeSqm: 'unit',
  buyerName: 'buyer',
  phone: 'buyer',
  email: 'buyer',
  country: 'buyer',
  rcNumber: 'buyer',
  contractPrice: 'sale',
  currency: 'sale',
  fxRate: 'sale',
  fxRateSource: 'sale',
  fxRateDate: 'sale',
  subscribedOn: 'sale',
  plan: 'sale',
  deposit: 'sale',
  months: 'sale',
  firstDueOn: 'sale',
  allocatedOn: 'sale',
  paidToDate: 'paid',
  paidAsAt: 'paid',
}

export const REGISTER_GROUP_LABELS: Readonly<Record<RegisterFieldGroup, string>> = {
  unit: 'Unit',
  buyer: 'Buyer',
  sale: 'Sale',
  paid: 'Paid to date',
}

export const REGISTER_FIELD_LABELS: Readonly<Record<RegisterField, string>> = {
  unitNumber: 'Unit number',
  block: 'Block',
  unitType: 'Unit type',
  sizeSqm: 'Size (m²)',
  buyerName: 'Buyer name',
  phone: 'Phone',
  email: 'Email',
  country: 'Country of residence',
  rcNumber: 'RC number',
  contractPrice: 'Contract price',
  currency: 'Currency',
  fxRate: 'FX rate',
  fxRateSource: 'FX rate source',
  fxRateDate: 'FX rate date',
  subscribedOn: 'Subscription date',
  plan: 'Plan',
  deposit: 'Deposit (% or amount)',
  months: 'Months',
  firstDueOn: 'First instalment due',
  allocatedOn: 'Allocated on',
  paidToDate: 'Paid to date',
  paidAsAt: 'Paid as at',
}

/**
 * Headings registers use, lower case, for the map step's suggestions. They grow from real files.
 * Never an ID, BVN or NIN heading (the redaction test checks).
 */
export const REGISTER_FIELD_SYNONYMS: Readonly<Record<RegisterField, readonly string[]>> = {
  unitNumber: [
    'unit number',
    'unit no',
    'unit no.',
    'unit',
    'plot',
    'plot no',
    'plot no.',
    'house no',
    'flat no',
    'unit id',
  ],
  block: ['block', 'phase block', 'street', 'cluster', 'zone'],
  unitType: ['unit type', 'type', 'house type', 'property type', 'product'],
  sizeSqm: ['size', 'size (m2)', 'size (m²)', 'sqm', 'm2', 'm²', 'plot size', 'area (sqm)'],
  buyerName: [
    'buyer',
    'buyer name',
    'name',
    'client',
    'client name',
    'subscriber',
    'customer',
    'allottee',
  ],
  phone: ['phone', 'phone number', 'phone no', 'mobile', 'telephone', 'tel', 'whatsapp', 'gsm'],
  email: ['email', 'e-mail', 'email address'],
  country: ['country', 'country of residence', 'residence', 'location'],
  rcNumber: ['rc number', 'rc no', 'rc', 'cac number', 'company rc'],
  contractPrice: [
    'contract price',
    'price',
    'sale price',
    'selling price',
    'amount',
    'total price',
    'value',
    'contract sum',
  ],
  currency: ['currency', 'ccy'],
  fxRate: ['fx rate', 'rate', 'exchange rate'],
  fxRateSource: ['fx source', 'rate source', 'fx rate source'],
  fxRateDate: ['fx date', 'rate date', 'fx rate date'],
  subscribedOn: [
    'subscription date',
    'date subscribed',
    'date of sale',
    'sale date',
    'date sold',
    'date',
    'offer date',
  ],
  plan: ['plan', 'payment plan', 'plan name'],
  deposit: [
    'deposit',
    'initial deposit',
    'deposit %',
    'deposit (%)',
    'down payment',
    'initial payment',
  ],
  months: ['months', 'tenure', 'tenor', 'duration', 'no of months', 'instalments'],
  firstDueOn: [
    'first due',
    '1st due',
    'first instalment',
    'first instalment date',
    '1st instalment',
  ],
  allocatedOn: [
    'allocated on',
    'allocated',
    'allocation date',
    'date allocated',
    'date of allocation',
  ],
  paidToDate: [
    'paid to date',
    'amount paid',
    'total paid',
    'paid',
    'payments to date',
    'amount received',
  ],
  paidAsAt: ['paid as at', 'as at', 'as at date', 'balance date', 'paid up to'],
}

/** The map step's suggestion for a heading: an exact synonym (case, spaces and colons aside). */
export function suggestRegisterField(heading: string): RegisterField | null {
  const h = heading.trim().toLowerCase().replace(/\s+/g, ' ').replace(/:$/, '')
  if (h === '') return null
  for (const field of REGISTER_FIELDS) {
    if (REGISTER_FIELD_SYNONYMS[field].includes(h)) return field
  }
  return null
}

/** Rows per sales register (question 6): one transaction commits it. */
export const MAX_REGISTER_ROWS = 2_000

/** Per-field bounds on what a row may carry (resources only: the checker's limits are fixable). */
export const REGISTER_CELL_LIMITS: Readonly<Record<RegisterField, number>> = {
  unitNumber: 40,
  block: 80,
  unitType: 80,
  sizeSqm: 40,
  buyerName: 200,
  phone: 40,
  email: 300,
  country: 60,
  rcNumber: 40,
  contractPrice: 40,
  currency: 20,
  fxRate: 40,
  fxRateSource: 40,
  fxRateDate: 40,
  subscribedOn: 40,
  plan: 80,
  deposit: 40,
  months: 20,
  firstDueOn: 40,
  allocatedOn: 40,
  paidToDate: 40,
  paidAsAt: 40,
}

export const REGISTER_PAID_FIELDS = [
  'paidToDate',
  'paidAsAt',
] as const satisfies readonly RegisterField[]
const BUYER_FIELDS = ['buyerName', 'phone', 'email'] as const satisfies readonly RegisterField[]

export type RegisterMapping = Partial<Record<RegisterField, string>>

/**
 * The mapping needs a unit number and type; with any buyer column, the buyer's name, a phone,
 * the price and the subscription date; each column once. Paid to date needs the right to bring
 * it (Finance create in the project's company). Returns the end-user problem, or null.
 */
export function registerMappingProblem(
  mapping: RegisterMapping,
  options: { paidAllowed: boolean },
): { code: 'mapping_incomplete' | 'paid_to_date_not_allowed'; message: string } | null {
  const incomplete = (message: string) => ({ code: 'mapping_incomplete' as const, message })
  const columns = Object.values(mapping).filter(Boolean)
  if (new Set(columns).size !== columns.length)
    return incomplete('Map each column to one field only.')
  if (!mapping.unitNumber) return incomplete('Map a column to Unit number.')
  if (!mapping.unitType) return incomplete('Map a column to Unit type.')
  const sells = BUYER_FIELDS.some((f) => mapping[f]) || mapping.contractPrice
  if (sells) {
    if (!mapping.buyerName) return incomplete('Map a column to Buyer name.')
    if (!mapping.phone) return incomplete('Map a column to Phone.')
    if (!mapping.contractPrice) return incomplete('Map a column to Contract price.')
    if (!mapping.subscribedOn) return incomplete('Map a column to Subscription date.')
  }
  const paid = REGISTER_PAID_FIELDS.some((f) => mapping[f])
  if (paid && !options.paidAllowed) {
    return {
      code: 'paid_to_date_not_allowed',
      message: 'Only people who record receipts import paid to date.',
    }
  }
  if (paid && !sells) return incomplete('Map the buyer and sale columns to import paid to date.')
  if (mapping.paidAsAt && !mapping.paidToDate) return incomplete('Map a column to Paid to date.')
  if (mapping.allocatedOn && !sells) {
    return incomplete('Map the buyer and sale columns to import Allocated on.')
  }
  return null
}

export type RegisterCells = Partial<Record<RegisterField, string>>

/** What a person chose in the preview (fixRow and fixGroup). */
export type RegisterRowFixes = {
  skip?: boolean
  /** `new`: Not the same person (create a buyer); `match` undoes it. */
  buyer?: 'new' | 'match'
  /** For a country with several zones. */
  timeZone?: string
  /** null: Leave blank. */
  areaId?: string | null
  /** The paid-up-to date for a row whose file has none. */
  asAt?: string
  /** An unknown type: create it with this kind, or use one of the project's. */
  type?: { createKind: UnitKind } | { unitTypeId: string }
}

/** A contact already in Vento Real Estate with this phone or email (the viewer may see). */
export type RegisterBuyerMatch = {
  contactId: string
  name: string
  via: 'phone' | 'email'
  /** Has the buyer role already. */
  isBuyer: boolean
  /** Has a phone and a country, so it can take the buyer role without a change to its details. */
  reachable: boolean
}

/** A unit already on the project, by number. */
export type RegisterExistingUnit = {
  id: string
  number: string
  status: UnitStatus
  archived: boolean
  /** An active reservation or an open subscription on it. */
  held: boolean
}

export type RegisterCheckContext = {
  /** Lagos today. */
  today: string
  /**
   * The Lagos day the import was started. Only sales made before it are imported (owner, 14 Dec
   * 2026): a sale on or after it is a new sale, which goes through Reserve or Subscribe and the
   * KYC activation gate.
   */
  importDay: string
  /** Land under the project is blocked for sales (caveat, dispute…). */
  landBlocked: boolean
  /** By `unitNumberKey`. */
  units: ReadonlyMap<string, RegisterExistingUnit>
  types: readonly { id: string; name: string; kind: UnitKind; sizeSqm: string }[]
  areas: readonly { id: string; name: string }[]
  /** The plan templates offered on the project, live. */
  templates: readonly { id: string; name: string; depositMinPercent: string; maxMonths: number }[]
  /** By `phone:<phoneKey>` and `email:<lower case>`. */
  matches: ReadonlyMap<string, RegisterBuyerMatch>
}

export type RegisterUnitValues = {
  number: string | null
  /** The project's unit, when the number exists. */
  existing: { id: string; status: UnitStatus } | null
  type: { id: string; name: string } | { newName: string; kind: UnitKind } | null
  /** The type as the file names it (the type group's key). */
  typeName: string | null
  areaId: string | null
  /** The block as the file names it (the block group's key). */
  blockName: string | null
  sizeSqm: string | null
}

export type RegisterBuyerValues = {
  /** Rows with the same phone or email share one buyer: `phone:…` or `email:…`. */
  key: string
  name: string | null
  kind: ContactKind
  phone: string | null
  email: string | null
  country: string | null
  timeZone: string | null
  rcNumber: string | null
  /** The contact to use, or null for a new one. */
  match: Pick<RegisterBuyerMatch, 'contactId' | 'name' | 'via' | 'isBuyer'> | null
  /** A match was found and set aside with Not the same person. */
  matchSetAside: boolean
  /** The contact set aside, and on which key: Import audits the override (ids only). */
  setAsideMatch: Pick<RegisterBuyerMatch, 'contactId' | 'via'> | null
}

export type RegisterSaleValues = {
  currency: Currency
  contractPrice: string
  contractPriceNgn: string
  fx: { rate: string; source: FxRateSource; date: string } | null
  subscribedOn: string
  planTemplateId: string | null
  planName: string
  /** The file's deposit as a percentage, to 2 dp, floored (the subscription's minimum). */
  depositMinPercent: string
  deposit: DepositInput
  depositAmount: string
  months: number
  firstInstalmentOn: string | null
  /** The schedule's digest, so commit can tell a changed rule. */
  scheduleDigest: string
}

export type RegisterRowValues = {
  unit: RegisterUnitValues
  buyer: RegisterBuyerValues | null
  sale: RegisterSaleValues | null
  opening: { amount: string; currency: Currency; asAt: string } | null
  /**
   * An allocation made before Vento Real Estate (slice 6 question 7): Import records it with no
   * letter and the unit `allocated`. Paper allocations are taken as they are, with no threshold.
   */
  allocatedOn: string | null
}

export type CheckedRegisterRow = {
  rowNumber: number
  status: ImportRowStatus
  /** A buyer column is filled. */
  sold: boolean
  values: RegisterRowValues
  problems: ImportProblem[]
}

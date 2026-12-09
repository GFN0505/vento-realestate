import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { money } from '../common/money'
import { id, isoDate } from '../common/schemas'
import { finishState } from './schema'

// The availability and price sheet (Sales slice 3, plan §2 and §5; design price-sheet.md §8).
// One read model feeds the staff preview, both PDFs, the public page and its PDF. It carries only
// what a buyer sees (owner, 8 Dec): per project its name, location and types; per type its name,
// finish, price and how many are left; the names of the plans offered. No unit number, size,
// block, charge, title stage, plan percentage, buyer, reservation, staff name or id.

export const PRICE_SHEET_STATES = ['ready', 'no_list', 'none_available'] as const
export type PriceSheetState = (typeof PRICE_SHEET_STATES)[number]

export const priceSheetContact = z.object({
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  website: z.string().nullable(),
  /** E.164. */
  whatsapp: z.string().nullable(),
  /** Handles without "@". */
  instagram: z.string().nullable(),
  facebook: z.string().nullable(),
  xHandle: z.string().nullable(),
  tiktok: z.string().nullable(),
})
export type PriceSheetContact = z.infer<typeof priceSheetContact>

/**
 * A row: every type with something for sale or taken (design §8.4). A type whose units are all
 * held back (not released, blocked, unpriced) isn't a row: "Sold out" would misstate it.
 */
export const priceSheetCardType = z.object({
  name: z.string(),
  finishState: finishState.nullable(),
  /** Over its units for sale, else over its priced units; null when none has a price. */
  minPrice: money.nullable(),
  maxPrice: money.nullable(),
  /** Units a buyer can take now; 0 is "Sold out" (some taken, the rest held back). */
  available: z.number().int().min(0),
})

/** One project's table: its types and the names of the plans it offers (Outright first). */
export const priceSheetCard = z.object({
  name: z.string(),
  location: z.string().nullable(),
  available: z.number().int().min(0),
  types: z.array(priceSheetCardType),
  plans: z.array(z.string()),
})
export type PriceSheetCard = z.infer<typeof priceSheetCard>
export type PriceSheetCardType = z.infer<typeof priceSheetCardType>

const sheetCompany = z.object({ name: z.string(), rcNumber: z.string().nullable() })

export const priceSheetModel = z.object({
  scope: z.literal('project'),
  state: z.enum(PRICE_SHEET_STATES),
  organizationName: z.string(),
  company: sheetCompany,
  /** When it was read (UTC); renderers write it in Lagos time. */
  asAt: z.iso.datetime(),
  card: priceSheetCard,
  /** The company's contact details from Branding; null when it has none. */
  contact: priceSheetContact.nullable(),
})
export type PriceSheetModel = z.infer<typeof priceSheetModel>

/** The combined sheet: one company, a card per project with a current list, by name. */
export const combinedSheetModel = z.object({
  scope: z.literal('combined'),
  organizationName: z.string(),
  company: sheetCompany,
  asAt: z.iso.datetime(),
  cards: z.array(priceSheetCard),
  contact: priceSheetContact.nullable(),
})
export type CombinedSheetModel = z.infer<typeof combinedSheetModel>

export const priceSheetLink = z.object({
  id,
  /**
   * The full address; null without Sales edit (manageLink), once turned off, or when the sealed
   * token can't be opened (a lost key: make a new link).
   */
  url: z.string().nullable(),
  createdAt: z.iso.datetime(),
  createdByName: z.string(),
  turnedOffAt: z.iso.datetime().nullable(),
  /** Undo works until then (turned off by a person, no newer link). */
  restorableUntil: z.iso.datetime().nullable(),
})
export type PriceSheetLink = z.infer<typeof priceSheetLink>

export const priceSheetInput = z.strictObject({ projectId: id })

export const priceSheetView = z.object({
  project: z.object({ id, name: z.string() }),
  state: z.enum(PRICE_SHEET_STATES),
  available: z.number().int().min(0),
  total: z.number().int().min(0),
  asAt: z.iso.datetime(),
  /** "From Phase 2 prices, current since 1 Nov 2026". */
  list: z.object({ name: z.string(), since: isoDate }).nullable(),
  /** Staff only: "Left out: 24 blocked by the caveat on Plot 22 · 3 without a price". */
  leftOut: z.object({
    /** Available units on blocked land, counted once however many blocks there are. */
    blocked: z.number().int().min(0),
    /** The active blocks; the parcel is named only to someone who may see it (Land view, its company). */
    blocks: z.array(z.object({ parcel: z.string().nullable(), what: z.string() })),
    /** Land is on and the project has no linked parcel: nothing is sold until one is linked. */
    needsParcel: z.boolean(),
    noPrice: z.number().int().min(0),
  }),
  link: priceSheetLink.nullable(),
  can: z.object({ share: z.boolean(), manageLink: z.boolean(), editBranding: z.boolean() }),
})
export type PriceSheetView = z.infer<typeof priceSheetView>

export const priceSheetLinkInput = z.strictObject({ projectId: id })
export const restorePriceSheetLinkInput = z.strictObject({ linkId: id })
export const priceSheetLinkOutput = z.object({ link: priceSheetLink })
export const priceSheetHtml = z.object({ html: z.string() })

/** The combined sheet: one company's projects, all of them or chosen (two or more). */
export const combinedSheetInput = z.strictObject({
  entityId: id,
  projectIds: z.union([z.literal('all'), z.array(id).min(2).max(50)]),
})

/** Why a chosen project isn't on the combined sheet: no current list, or nothing to sell. */
export const COMBINED_LEFT_OUT_REASONS = ['no_current_list', 'none_available'] as const
export type CombinedLeftOutReason = (typeof COMBINED_LEFT_OUT_REASONS)[number]

export const combinedSheetView = z.object({
  company: z.object({ id, name: z.string() }),
  asAt: z.iso.datetime(),
  /** On the sheet, by name. */
  projects: z.array(z.object({ id, name: z.string(), available: z.number().int().min(0) })),
  /** "Left out: Parkview, no current price list". */
  leftOut: z.array(z.object({ id, name: z.string(), reason: z.enum(COMBINED_LEFT_OUT_REASONS) })),
})
export type CombinedSheetView = z.infer<typeof combinedSheetView>

// Words and maths both renderers share.

/** "85000000.00" → "₦85,000,000"; kobo only when there are any (prices are whole naira). */
export function sheetNaira(amount: string): string {
  const value = new Decimal(amount)
  const [whole = '0', minor = '00'] = value.abs().toFixed(2).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `₦${grouped}${minor === '00' ? '' : `.${minor}`}`
}

/** "₦85,000,000 – ₦90,000,000", or one price when they're equal. */
export function sheetPriceRange(min: string, max: string): string {
  return new Decimal(min).eq(max) ? sheetNaira(min) : `${sheetNaira(min)} – ${sheetNaira(max)}`
}

/** Outright: all of it at once (100% deposit or no months). */
export function isOutright(plan: { depositPercent: string; months: number }): boolean {
  return plan.months === 0 || new Decimal(plan.depositPercent).eq(100)
}

/**
 * The plan names a row shows (design §8.2): Outright first, then by months, names only; past
 * three, the first two and "+N more".
 */
export function planNamesLine(
  plans: readonly { name: string; depositPercent: string; months: number }[],
): string[] {
  const ordered = [...plans].sort(
    (a, b) => Number(isOutright(b)) - Number(isOutright(a)) || a.months - b.months,
  )
  const names = ordered.map((p) => p.name)
  return names.length <= 3 ? names : [...names.slice(0, 2), `+${names.length - 2} more`]
}

export const PRICE_SHEET_WORDS = {
  eyebrow: 'Available units and prices',
  /** The single-project sheet's table heading (the band names the project). */
  homes: 'Available homes',
  soldOut: 'Sold out',
  left: 'left',
  columns: ['Home type', 'Price', 'Units left', 'Payment plan'] as const,
  combinedTitle: (month: string) => `Available units · ${month}`,
  asAtDay: (day: string) => `Prices as at ${day}`,
  continued: (location: string | null) => (location ? `${location} · continued` : 'Continued'),
  download: 'Download PDF',
  noPlans: 'Ask us about plans',
  noPricesPublic: "Prices for this project aren't available right now.",
  allTaken: (project: string) =>
    `All units in ${project} are taken. Contact the developer about the next phase.`,
  gone: 'This price sheet is no longer shared. Contact the developer for current prices.',
  tooMany: 'Too many requests. Try again in a minute.',
  pdfFailed: "We couldn't make the PDF. Try again.",
  failed: 'Something went wrong on our side. Try again in a minute.',
  noListStaff: (project: string) =>
    `${project} has no current price list. Prices can be shared once one is approved.`,
  noneAvailableStaff: 'No units are available to share.',
  validity: (asAt: string) =>
    `Prices and availability as at ${asAt} (Lagos). They can change without notice; a unit is yours only once your letter of offer is issued. Prices in naira.`,
  /** og:description (design §8.5): the count, no price. */
  unitsAvailable: (n: number) => `${n} ${n === 1 ? 'unit' : 'units'} available`,
} as const

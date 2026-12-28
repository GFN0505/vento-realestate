import { Decimal, toMoneyString } from '../common/decimal'
import type { ContactRole } from '../contacts/catalog'
import type { PoLineKind, VendorTrade } from '../projects/procurement-catalog'
import type { StatutoryCode } from '../statutory/codes'
import { type BillLineKind, INVOICE_ROUNDING_LIMIT, type WhtCategory } from './catalog'

// A bill's maths (Finance slice 8 plan §4; decisions 0079 and 0080). Decimal throughout, half up,
// rounded once per figure; the API and the web call the same functions, and the database checks
// hold the same rules (0108). Product rules only: rates come from `statutory_rules`.

/** quantity × rate, half up to the kobo (Postgres round(q * r, 2)). RangeError past numeric(14,2). */
export function billLineAmount(quantity: string, rate: string): string {
  return toMoneyString(new Decimal(quantity).times(rate))
}

/** amount × rate ÷ 100, half up to the kobo. `ratePercent` "7.5000" is 7.5%. */
export function billLineVat(amount: string, ratePercent: string): string {
  return toMoneyString(new Decimal(amount).times(ratePercent).div(100))
}

export type BillTotals = {
  /** Σ line amounts. */
  subtotal: string
  /** Σ line VAT. */
  vat: string
  /** subtotal + vat. */
  lines: string
  /** invoice total − lines: what posts to the rounding role when it agrees (signed). */
  rounding: string
  /** What the bill is for: the invoice total when it agrees, else the lines. */
  total: string
  /** |invoice − lines| < ₦1.00 (plan Q6). */
  agrees: boolean
}

/**
 * The bill's figures from its lines and the typed invoice total. A difference under ₦1.00 is the
 * bill's rounding (it posts on its own line); ₦1.00 or more doesn't agree and is refused.
 */
export function billTotals(
  lines: readonly { amount: string; vat: string }[],
  invoiceTotal: string,
): BillTotals {
  const subtotal = lines.reduce((t, l) => t.plus(l.amount), new Decimal(0))
  const vat = lines.reduce((t, l) => t.plus(l.vat), new Decimal(0))
  const sum = subtotal.plus(vat)
  const difference = new Decimal(invoiceTotal).minus(sum)
  const agrees = difference.abs().lt(INVOICE_ROUNDING_LIMIT)
  return {
    subtotal: toMoneyString(subtotal),
    vat: toMoneyString(vat),
    lines: toMoneyString(sum),
    rounding: toMoneyString(difference),
    total: toMoneyString(agrees ? invoiceTotal : sum),
    agrees,
  }
}

/** A goods-received line a bill can take from: what's left on it after other bills' takes. */
export type DeliveryLine = {
  /** The goods-received line. */
  id: string
  receivedOn: string
  /** Ties on one day go by the order the deliveries were recorded. */
  order: number
  reversed: boolean
  /** Accepted less what non-void bills (other than this one) take. */
  available: string
}

export type DeliveryTake = { deliveryLineId: string; quantity: string }

/**
 * Takes `quantity` from a PO line's live deliveries, oldest received first (0079). Null when
 * they hold less than asked: the caller refuses with the unbilled words.
 */
export function takeFromDeliveries(
  quantity: string,
  deliveries: readonly DeliveryLine[],
): DeliveryTake[] | null {
  let left = new Decimal(quantity)
  const takes: DeliveryTake[] = []
  const oldestFirst = deliveries
    .filter((d) => !d.reversed && new Decimal(d.available).gt(0))
    .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn) || a.order - b.order)
  for (const d of oldestFirst) {
    if (left.lte(0)) break
    const take = Decimal.min(left, d.available)
    takes.push({ deliveryLineId: d.id, quantity: take.toFixed(3) })
    left = left.minus(take)
  }
  return left.gt(0) ? null : takes
}

/** The quantity still unbilled on a PO line's live deliveries. */
export function availableOf(deliveries: readonly DeliveryLine[]): string {
  return deliveries
    .filter((d) => !d.reversed)
    .reduce((t, d) => t.plus(d.available), new Decimal(0))
    .toFixed(3)
}

/**
 * The 2120 value one take clears on approval (0079): `round(quantity × rate, 2)`, except the take
 * that finishes the delivery line, which clears exactly what is left of its stored value. Never
 * more than is left, so many small takes can't clear past the received value.
 * `already` counts approved, non-void bills' takes on the same delivery line only.
 */
export function clearedValue(
  take: { quantity: string },
  delivery: { quantityAccepted: string; rate: string; value: string },
  already: { quantity: string; cleared: string },
): string {
  const left = new Decimal(delivery.value).minus(already.cleared)
  const finishes = new Decimal(already.quantity).plus(take.quantity).gte(delivery.quantityAccepted)
  if (finishes) return toMoneyString(Decimal.max(left, 0))
  const value = new Decimal(billLineAmount(take.quantity, delivery.rate))
  return toMoneyString(Decimal.max(Decimal.min(value, left), 0))
}

/**
 * The WHT category a new line starts with (plan rule 10, Q9). A PO line follows its kind; a free
 * line follows the vendor: a contractor builds, plant hire is rent, anyone else supplies goods.
 * Always changeable.
 */
export function whtPrefill(
  line: { kind: BillLineKind; poLineKind?: PoLineKind | null },
  vendor: { roles: readonly ContactRole[]; trades: readonly VendorTrade[] },
): WhtCategory {
  if (line.kind === 'po') {
    return line.poLineKind === 'work' ? 'building_construction' : 'supply_goods'
  }
  if (vendor.roles.includes('contractor')) return 'building_construction'
  if (vendor.trades.includes('plant_hire')) return 'rent'
  return 'supply_goods'
}

/**
 * What invoice numbers are compared without (rule 3): ASCII white space, the no-break spaces a PDF
 * copy brings (U+00A0, U+2007, U+202F), zero-width characters (U+200B–U+200D, U+FEFF), dashes,
 * slashes and dots. Spelled out rather than `\s`, because JavaScript's and Postgres's `\s` differ.
 * 0107's generated `invoice_key` uses the same set, character for character.
 *
 * As regex source text (escapes, not the characters): both engines read `\t`, `\v` and `\uXXXX`
 * alike inside a bracket, so the schema builds the column's expression from this same string.
 */
export const INVOICE_KEY_IGNORED = String.raw`\t\n\v\f\r \u00a0\u2007\u202f\u200b-\u200d\ufeff/.-`

const IGNORED = new RegExp(`[${INVOICE_KEY_IGNORED}]`, 'g')
const LOWER_ASCII = /[a-z]/g

/**
 * How invoice numbers are compared (rule 3): the ignored characters dropped, then a–z upper
 * cased. Only ASCII letters change case, as the database's `translate` does whatever its locale,
 * so the service's check and the unique index never disagree.
 */
export function invoiceKey(invoiceNumber: string): string {
  return invoiceNumber.replace(IGNORED, '').replace(LOWER_ASCII, (c) => c.toUpperCase())
}

/**
 * The statutory rule a category reads for the payee's residency (plan §3): null for None. The
 * rate itself is only ever read from `statutory_rules` on the day.
 */
export function whtRuleCode(category: WhtCategory, resident: boolean): StatutoryCode | null {
  if (category === 'none') return null
  return `wht.${category}.${resident ? 'resident' : 'non_resident'}`
}

/**
 * A line's WHT at a rule's rate (plan §2 *WHT preview*): `round(amount × rate × multiplier ÷ 100,
 * 2)`, half up once. The amount is before VAT; `multiplier` is the no-TIN rule's value (1 with a
 * TIN). The rate and the multiplier are only ever read from `statutory_rules` on the day.
 */
export function billLineWht(amount: string, ratePercent: string, multiplier = '1'): string {
  return toMoneyString(new Decimal(amount).times(ratePercent).times(multiplier).div(100))
}

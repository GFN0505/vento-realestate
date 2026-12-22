import { Decimal, toMoneyString } from '../common/decimal'
import { planPriceChangeAmount } from '../payments/money'
import { addDays } from '../projects/days'

// A subscription's price lines (Sales plan §2 *Price and currency*, questions 4–5). Pure and
// decimal.js only, so the New subscription flow, the server and the database checks agree to the
// kobo. Rounding happens at three named places, each half away from zero (decimal.js
// ROUND_HALF_UP, Postgres round(numeric)):
//   discount from a %   → whole naira;
//   plan price change   → whole naira (payments' planPriceChangeAmount);
//   foreign price       → NGN ÷ rate, to the cent, then fixed.

/** How the discount was typed: a percentage of the list price, or an amount in naira. */
export type DiscountEntry = { kind: 'percent' | 'amount'; value: string }

/**
 * The discount in naira: a typed amount as given, a % of the list price rounded half up to the
 * whole naira (question 5): 7% of ₦72,000,000 → "5040000.00"; 2.5% of ₦85,000,050 → "2125001.00".
 */
export function discountAmount(listPrice: string, entry: DiscountEntry | null): string {
  if (!entry) return '0.00'
  if (entry.kind === 'amount') return toMoneyString(entry.value)
  return toMoneyString(new Decimal(listPrice).times(entry.value).div(100).toDecimalPlaces(0))
}

/** Up to the limit needs no approval: `discount ≤ list × limit ÷ 100`, exact (5.00% passes, 5.01% doesn't). */
export function withinDiscountLimit(
  listPrice: string,
  discount: string,
  limitPercent: string,
): boolean {
  return new Decimal(discount).lte(new Decimal(listPrice).times(limitPercent).div(100))
}

/** The discount as a % of the list price, to 2 dp, for words ("7.00"). */
export function discountPercentOf(listPrice: string, discount: string): string {
  const list = new Decimal(listPrice)
  if (list.isZero()) return '0.00'
  return new Decimal(discount).div(list).times(100).toDecimalPlaces(2).toFixed(2)
}

export type ContractPriceLines = {
  listPrice: string
  discountAmount: string
  /** List − discount. */
  afterDiscount: string
  planChangePercent: string
  /** Signed: "+9547200.00" is "9547200.00", a reduction is negative. */
  planChangeAmount: string
  /** List − discount ± plan change, in naira. */
  contractPriceNgn: string
}

/**
 * Contract price = list − discount ± the plan's change on the price after discount (payments
 * question 4). ₦85,000,000, ₦5,440,000 off, +12% → change ₦9,547,200 → ₦89,107,200. Throws
 * RangeError when a figure can't be stored; the caller refuses a discount above the list first.
 */
export function contractPrice(input: {
  listPrice: string
  discountAmount: string
  planChangePercent: string
}): ContractPriceLines {
  const after = toMoneyString(new Decimal(input.listPrice).minus(input.discountAmount))
  const change = planPriceChangeAmount(after, input.planChangePercent)
  return {
    listPrice: toMoneyString(input.listPrice),
    discountAmount: toMoneyString(input.discountAmount),
    afterDiscount: after,
    planChangePercent: new Decimal(input.planChangePercent).toFixed(2),
    planChangeAmount: change,
    contractPriceNgn: toMoneyString(new Decimal(after).plus(change)),
  }
}

/**
 * A naira amount in a foreign currency at `rate` (NGN per unit), half up to the cent, then fixed
 * for the life of the sale: ₦82,320,000 at 1,960 → "42000.00". The database pins the same figure
 * without dividing: (price − 0.005) × rate ≤ NGN < (price + 0.005) × rate.
 */
export function foreignAmount(amountNgn: string, rate: string): string {
  return toMoneyString(new Decimal(amountNgn).div(rate))
}

/** The last day the offer stands: today (Lagos) + the offer period. The deposit is due by then. */
export function offerValidUntil(today: string, offerDays: number): string {
  return addDays(today, offerDays)
}

/** "ends in 31 h", "ends in 2 days", "ends in 15 min", or "Hold ended" once past. */
export function reservationEndsWords(heldUntil: Date, now: Date): string {
  const minutes = Math.floor((heldUntil.getTime() - now.getTime()) / 60_000)
  if (minutes <= 0) return 'Hold ended'
  if (minutes < 60) return `ends in ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `ends in ${hours} h`
  return `ends in ${Math.floor(hours / 24)} days`
}

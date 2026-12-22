import { Decimal, toMoneyString } from '../common/decimal'

// Money helpers the schedule and Sales' contract price share. Decimal on 2-dp strings, half up
// (decimal.js ROUND_HALF_UP and Postgres round() both round a tie away from zero), never floats.

/**
 * A template's price change on the price after discount, rounded half up to the whole naira
 * (Sales plan §3: `round((list_price - discount_amount) * percent / 100, 0)`), signed:
 * 79,560,000 at +12% → "9547200.00"; 72,000,000 at −5% → "-3600000.00".
 */
export function planPriceChangeAmount(priceAfterDiscount: string, percent: string): string {
  return toMoneyString(new Decimal(priceAfterDiscount).times(percent).div(100).toDecimalPlaces(0))
}

/**
 * A foreign amount's NGN equivalent at a recorded rate, half up to the kobo: what Postgres's
 * `round(amount * fx_rate, 2)` gives. £2,450.00 at 1960 → "4802000.00". Display and stored
 * equivalents only; never used to convert a schedule row again.
 */
export function amountNgn(amount: string, rate: string): string {
  return toMoneyString(new Decimal(amount).times(rate))
}

/** Σ amounts, exact. */
export function sumAmounts(amounts: readonly string[]): string {
  return toMoneyString(amounts.reduce((s, a) => s.plus(a), new Decimal(0)))
}

/**
 * The "≈ ₦" beside a foreign amount, for display only: half up to the kobo and never capped, so
 * a huge rate can't make a schedule fail (it is never stored; a stored equivalent uses
 * `amountNgn`, which refuses what numeric(14,2) can't hold).
 */
export function displayAmountNgn(amount: string, rate: string): string {
  const value = new Decimal(amount).times(rate).toDecimalPlaces(2)
  return value.isZero() ? '0.00' : value.toFixed(2)
}

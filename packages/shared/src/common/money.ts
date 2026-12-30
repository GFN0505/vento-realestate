import { z } from 'zod'
import { Decimal, toMoneyString } from './decimal'

// Kept apart from schemas.ts so screens that only need ids or dates don't load decimal.js.

// numeric(14,2): up to 12 digits before the point and 2 after.
const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/
const SIGNED_MONEY_PATTERN = /^-?\d{1,12}(\.\d{1,2})?$/
const MONEY_MESSAGE = 'Enter an amount like 1250000 or 1250000.50'

/**
 * A money amount as a decimal string (e.g. "1250000.00"), never a number. Zero or more:
 * prices, receipts and instalments are never negative. Normalises to exactly 2 decimals.
 */
export const money = z
  .string()
  .trim()
  .regex(MONEY_PATTERN, { message: MONEY_MESSAGE })
  .transform(toMoneyString)

/** A money amount that may be negative. Only for adjustments, balances and reversals. */
export const signedMoney = z
  .string()
  .trim()
  .regex(SIGNED_MONEY_PATTERN, { message: MONEY_MESSAGE })
  .transform(toMoneyString)

/**
 * A sum of many amounts as text (a journal's total, a run's value): it may pass numeric(14,2),
 * so 18 digits, never negative, always with kobo. Output only.
 */
export const ledgerTotal = z.string().regex(/^\d{1,18}\.\d{2}$/)

/**
 * Naira to Paystack's kobo (Finance slice 12 plan §4): exactly ×100 with the decimal library, as a
 * string of digits. Refuses anything with more than 2 decimal places or below zero, so a rounding
 * never hides in the conversion.
 */
export function toKobo(amount: string): string {
  const d = new Decimal(amount)
  const kobo = d.times(100)
  if (!kobo.isInteger() || kobo.isNegative()) {
    throw new RangeError(`${amount} is not a whole number of kobo`)
  }
  return kobo.toFixed(0)
}

/** numeric(14,2) holds at most 14 digits of kobo (₦999,999,999,999.99). */
export const KOBO_MAX_DIGITS = 14

/** Whether Paystack's kobo fits a money column: whole, not negative, at most 14 digits. */
export function koboFits(kobo: number | string): boolean {
  if (typeof kobo === 'number' && !Number.isSafeInteger(kobo)) return false
  return /^\d{1,14}$/.test(String(kobo).replace(/^0+(?=\d)/, ''))
}

/**
 * Paystack's kobo (an integer, as Paystack sends it, or its digits) to a naira money string. Refuses
 * a fraction, a negative, anything that isn't a number, or more than a money column holds.
 */
export function fromKobo(kobo: number | string): string {
  if (!koboFits(kobo)) throw new RangeError('Paystack amounts are whole kobo, at most 14 digits')
  const text = String(kobo)
  return toMoneyString(new Decimal(text).dividedBy(100))
}

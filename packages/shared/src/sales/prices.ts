import { Decimal, toMoneyString } from '../common/decimal'
import type { PriceChargeBasis, PriceListPhase, PriceListStatus, RoundTo } from './catalog'

// Price-list rules (plan §2, decision 0040). Money is Decimal on 2-dp strings, half up, never
// floats. `currentList` is the TS twin of the API's SQL fragment (modules/sales/price-sql.ts); a
// parity test keeps them equal. Today is a Lagos calendar day passed in, never the clock.

export type DatedList = {
  id: string
  status: PriceListStatus
  /** "2026-12-07". */
  effectiveFrom: string
}

/** The approved list with the latest date on or before `today`, or null: the current list. */
export function currentList<T extends DatedList>(lists: readonly T[], today: string): T | null {
  let best: T | null = null
  for (const l of lists) {
    if (l.status !== 'approved' || l.effectiveFrom > today) continue
    // Two approved lists never share a date (unique index); the id only makes ties impossible.
    if (
      !best ||
      l.effectiveFrom > best.effectiveFrom ||
      (l.effectiveFrom === best.effectiveFrom && l.id > best.id)
    ) {
      best = l
    }
  }
  return best
}

/**
 * An approved list's phase among the project's approved lists on `today`: current, scheduled
 * (dated after today) or superseded. Null for a draft.
 */
export function listPhase(
  list: DatedList,
  lists: readonly DatedList[],
  today: string,
): PriceListPhase | null {
  if (list.status !== 'approved') return null
  if (list.effectiveFrom > today) return 'scheduled'
  return currentList(lists, today)?.id === list.id ? 'current' : 'superseded'
}

/**
 * Schedule next phase: `price` raised by `percent` and rounded half up to the nearest `roundTo`
 * (or to the kobo without it). 85,000,000 + 8% to ₦1,000,000 → "92000000.00".
 */
export function raiseBy(price: string, percent: string, roundTo: RoundTo | null): string {
  const raised = new Decimal(price).times(new Decimal(percent).div(100).plus(1))
  if (!roundTo) return toMoneyString(raised)
  const step = new Decimal(roundTo)
  return toMoneyString(raised.div(step).toDecimalPlaces(0).times(step))
}

export type ChargeTerms = {
  basis: PriceChargeBasis
  amount: string | null
  percent: string | null
}

/** A charge on a price: the fixed amount, or `percent` of the price to the kobo. */
export function chargeAmount(charge: ChargeTerms, price: string): string {
  if (charge.basis === 'fixed') return toMoneyString(charge.amount ?? '0')
  return toMoneyString(new Decimal(price).times(charge.percent ?? '0').div(100))
}

/**
 * The change from one price to the next, to one decimal place: "+8.2%", "-3.5%", "0.0%"; "new"
 * when there was no price before.
 */
export function priceChangePercent(before: string | null, after: string): string {
  if (before === null || new Decimal(before).isZero()) return 'new'
  const change = new Decimal(after).minus(before).div(before).times(100).toDecimalPlaces(1)
  const text = change.abs().toFixed(1)
  if (change.isZero()) return '0.0%'
  return change.isNeg() ? `-${text}%` : `+${text}%`
}

/** "5%" or "12.5%": a stored numeric(7,4) percent without trailing zeros. */
export function percentText(percent: string): string {
  return `${new Decimal(percent).toString()}%`
}

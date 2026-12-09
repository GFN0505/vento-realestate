import { Decimal } from '@vento/shared'
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { subscriptions } from '@/db/schema'

// Owner decision A (9 Dec 2026): a foreign sale's rate more than the organization's tolerance
// (default 5%) off the last rate used for that currency goes through the same approval as a
// discount above the limit, so a typo'd or favourable rate can't fix a price on one say-so. With
// no earlier rate there's nothing to compare, so no check.

export type FxCheck = {
  lastRate: string
  /** How far off, as a % of the last rate, to 2 places ("6.12"). */
  offPercent: string
  within: boolean
}

/** The last rate this organization used for the currency (newest sale first), or null. */
export async function lastFxRate(
  db: DbOrTx,
  organizationId: string,
  currency: string,
): Promise<string | null> {
  const [row] = await db
    .select({ rate: subscriptions.fxRate })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.organizationId, organizationId),
        eq(subscriptions.currency, currency),
        isNotNull(subscriptions.fxRate),
      ),
    )
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(1)
  return row?.rate ?? null
}

/** Pure: whether `rate` is within `tolerancePercent` of `lastRate` (exactly on it passes). */
export function fxWithin(rate: string, lastRate: string, tolerancePercent: string): FxCheck {
  const last = new Decimal(lastRate)
  const off = new Decimal(rate).minus(last).abs().div(last).times(100)
  return {
    lastRate,
    offPercent: off.toDecimalPlaces(2).toFixed(2),
    within: off.lte(tolerancePercent),
  }
}

/** The check for a sale, or null for naira or a currency with no earlier rate. */
export async function fxCheck(
  db: DbOrTx,
  organizationId: string,
  input: { currency: string; fx: { rate: string } | null },
  tolerancePercent: string,
): Promise<FxCheck | null> {
  if (input.currency === 'NGN' || !input.fx) return null
  const last = await lastFxRate(db, organizationId, input.currency)
  return last ? fxWithin(input.fx.rate, last, tolerancePercent) : null
}

import {
  type FxRateSource,
  offeredRate as offeredOf,
  type RateRef,
  rateLabel,
  rateWindow,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// The rate Vento Real Estate offers for a currency on a day (Finance slice 7 plan §5 "Offered
// rate", decision 0077): the live rates dated in the day's window, read by the
// (organization, currency, rate_date desc) index, then the shared rule picks one. Rates belong to
// the organization (no company scope).

export type LiveRate = {
  id: string
  currency: string
  date: string
  rate: string
  source: FxRateSource
}

/**
 * The organization's live rates for `currency` dated in `on`'s window, latest first. `lock:
 * 'share'` holds them FOR SHARE, so a correction or withdrawal waits for the caller to commit.
 */
export async function windowRates(
  db: DbOrTx,
  organizationId: string,
  currency: string,
  on: string,
  options: { lock?: 'share' } = {},
): Promise<LiveRate[]> {
  const { from, to } = rateWindow(on)
  const result = await db.execute<LiveRate>(sql`
    select id, currency, rate_date::text as date, rate::text as rate, source::text as source
    from fx_rates
    where organization_id = ${organizationId} and currency = ${currency}
      and rate_date between ${from} and ${to} and withdrawn_at is null
    order by rate_date desc, id
    ${options.lock === 'share' ? sql`for share` : sql``}
  `)
  return result.rows
}

/** A rate as records name it, labelled for `on` ("CBN · Fri 8 Jan 2027" when borrowed). */
export const toRateRef = (r: LiveRate, on?: string): RateRef => ({
  id: r.id,
  rate: r.rate,
  source: r.source,
  date: r.date,
  label: rateLabel(r, on),
})

/**
 * The offered rate for `currency` on `on`, or null. `sources` narrows it (Record receipt asks for
 * CBN only); `lock: 'share'` holds the window's rows until the caller commits.
 */
export async function offeredRate(
  db: DbOrTx,
  organizationId: string,
  currency: string,
  on: string,
  options: { lock?: 'share'; sources?: readonly FxRateSource[] } = {},
): Promise<LiveRate | null> {
  if (currency === 'NGN') return null
  const rates = await windowRates(db, organizationId, currency, on, options)
  return offeredOf(rates, currency, on, options.sources)
}

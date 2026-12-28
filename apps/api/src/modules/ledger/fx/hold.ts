import type { FxRateSource } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// A record that copies a rate (receipt, sale, refund payment, opening line, journal draft line)
// holds the listed rate it cites FOR SHARE until its transaction commits (decision 0077). A
// correction, removal or withdrawal locks the rate FOR UPDATE and then asks whether anything
// cites it, so it waits for the writer and finds the record; a writer that starts after the
// correction waits for it and then copies a value the list no longer has (not a use).
//
// Lock order: a writer takes its own locks (sale, refund, draft, round) and then these, in id
// order; a rate change takes only the one rate's lock and reads the rest without locking. Writers
// share FOR SHARE among themselves, so neither side can wait on the other in a cycle.

export type RateCite = { currency: string; date: string; source: FxRateSource }

/** Holds the live listed rates matching `cites` (naira and repeats skipped), in id order. */
export async function holdCitedRates(
  tx: DbOrTx,
  organizationId: string,
  cites: readonly (RateCite | null | undefined)[],
): Promise<void> {
  const keys = new Map<string, RateCite>()
  for (const c of cites) {
    if (c && c.currency !== 'NGN') keys.set(`${c.currency}|${c.date}|${c.source}`, c)
  }
  if (keys.size === 0) return
  const rows = sql.join(
    [...keys.values()].map((c) => sql`(${c.currency}, ${c.date}::date, ${c.source})`),
    sql`, `,
  )
  await tx.execute(sql`
    select f.id from fx_rates f
    where f.organization_id = ${organizationId} and f.withdrawn_at is null
      and (f.currency::text, f.rate_date, f.source::text) in (${rows})
    order by f.id
    for share of f
  `)
}

/** One record's cited rate; nothing for naira or no rate. */
export function holdCitedRate(
  tx: DbOrTx,
  organizationId: string,
  cite: RateCite | null | undefined,
): Promise<void> {
  return holdCitedRates(tx, organizationId, [cite])
}

/** The cite of a stored row shape (`currency`, `fxRateSource`, `fxRateDate`), or null. */
export const citeOf = (r: {
  currency: string
  fxRateSource: FxRateSource | null
  fxRateDate: string | null
}): RateCite | null =>
  r.fxRateSource && r.fxRateDate
    ? { currency: r.currency, date: r.fxRateDate, source: r.fxRateSource }
    : null

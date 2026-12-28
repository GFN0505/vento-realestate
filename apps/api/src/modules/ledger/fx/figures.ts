import {
  Decimal,
  type FxCurrency,
  MONEY_LIMIT,
  rateNotOfferedMessage,
  rateOptions,
  revaluationDigest,
  revalueUnit,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { badRequest } from '@/lib/errors'
import { type LiveRate, windowRates } from './offered'
import { readUnits, type Unit } from './units'

// A revaluation worked out as at a day (Finance slice 7 plan §2 rules 5–8, §5 "Preview" steps
// 4–8; decision 0078): the company's units from its lines, a rate per currency, and each unit's
// new naira and difference, rounded once, half up, to the kobo. The preview, the post (again,
// under the books row's lock) and the close checklist all use this one function, so what the
// page shows is what posts and what the checklist checks.

export type RatePick = { currency: FxCurrency; rateId: string }

export type WorkedUnit = Unit & {
  rate: LiveRate | null
  newNgn: string | null
  difference: string | null
  /** Currency balance 0 with naira left: cleared to 0 by the run (owner Q6). */
  settled: boolean
  /** Its new naira (or difference) would be past numeric(14,2). */
  tooLarge: boolean
}

export type CurrencyRate = {
  currency: FxCurrency
  chosen: LiveRate | null
  /** Every live rate in the date's window, in the order they'd be offered. */
  options: LiveRate[]
  missing: boolean
  /** The chosen rate is the one the latest run on this date used. */
  usedByLastRun: boolean
}

export type WorkedOut = {
  units: WorkedUnit[]
  rates: CurrencyRate[]
  totals: { currency: FxCurrency; net: string }[]
  /** Σ differences (the run's gain, negative a loss). */
  net: string
  /** Units whose difference isn't 0. */
  changed: number
  /** Σ |difference| (the checklist's amount). */
  size: string
  missing: FxCurrency[]
  /** The first unit past numeric(14,2), or of a currency whose net is. */
  tooLarge: WorkedUnit | null
  /** The first unit that would move naira on an archived or switched-off account. */
  unusable: WorkedUnit | null
  digest: string
}

/** The rate each currency had in the company's latest run on `on` (of the date's kind). */
export async function lastRunRates(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  on: string,
): Promise<Map<string, string>> {
  const result = await tx.execute<{ currency: string; fx_rate_id: string }>(sql`
    select distinct l.currency::text as currency, l.fx_rate_id
    from fx_revaluation_lines l
    where l.organization_id = ${organizationId}
      and l.revaluation_id = (
        select r.id from fx_revaluations r
        where r.organization_id = ${organizationId} and r.entity_id = ${entityId}
          and r.revalued_on = ${on}
        order by r.created_at desc, r.id desc limit 1)
  `)
  return new Map(result.rows.map((r) => [r.currency, r.fx_rate_id]))
}

function figures(u: Unit, rate: LiveRate | null): WorkedUnit {
  const settled = new Decimal(u.balance).isZero() && !new Decimal(u.carrying).isZero()
  const none = { ...u, rate, newNgn: null, difference: null, settled, tooLarge: false }
  if (!rate) return none
  try {
    return { ...none, ...revalueUnit(u.balance, u.carrying, rate.rate) }
  } catch (error) {
    // revalueUnit refuses a figure numeric(14,2) can't hold (plan §12): said in words, not a 500.
    if (error instanceof RangeError) return { ...none, tooLarge: true }
    throw error
  }
}

/**
 * Each currency's rate: the one picked (refused with `rate_not_offered` unless it is a live rate
 * of that currency in the window), else the one the latest run on the date used while it is still
 * live there, else the offered rate. `lock` holds the window's rates FOR SHARE (the post), so a
 * correction or withdrawal waits for the run to commit.
 */
async function chooseRates(
  tx: DbOrTx,
  q: { organizationId: string; entityId: string; on: string },
  currencies: readonly FxCurrency[],
  picks: readonly RatePick[],
  lock: boolean,
): Promise<CurrencyRate[]> {
  const last =
    currencies.length > 0 ? await lastRunRates(tx, q.organizationId, q.entityId, q.on) : new Map()
  const out: CurrencyRate[] = []
  for (const currency of currencies) {
    const live = await windowRates(
      tx,
      q.organizationId,
      currency,
      q.on,
      lock ? { lock: 'share' } : {},
    )
    const options = rateOptions(live, currency, q.on)
    const pick = picks.find((p) => p.currency === currency)
    const picked = pick ? options.find((r) => r.id === pick.rateId) : undefined
    if (pick && !picked) throw badRequest('rate_not_offered', rateNotOfferedMessage(currency, q.on))
    const lastId = last.get(currency)
    const chosen = picked ?? options.find((r) => r.id === lastId) ?? options[0] ?? null
    out.push({
      currency,
      chosen,
      options,
      missing: chosen === null,
      usedByLastRun: chosen !== null && chosen.id === lastId,
    })
  }
  return out
}

/** The units, rates and figures for a company as at `on`. */
export async function workOut(
  tx: DbOrTx,
  q: { organizationId: string; entityId: string; on: string },
  picks: readonly RatePick[] = [],
  options: { lock?: boolean } = {},
): Promise<WorkedOut> {
  const raw = await readUnits(tx, q.organizationId, q.entityId, q.on)
  const currencies = [...new Set(raw.map((u) => u.currency))].sort()
  const rates = await chooseRates(tx, q, currencies, picks, options.lock ?? false)
  const byCurrency = new Map(rates.map((r) => [r.currency, r.chosen]))
  const units = raw.map((u) => figures(u, byCurrency.get(u.currency) ?? null))
  const nets = new Map<FxCurrency, Decimal>()
  for (const u of units) {
    if (u.difference === null) continue
    nets.set(u.currency, (nets.get(u.currency) ?? new Decimal(0)).plus(u.difference))
  }
  // A currency's offset line is one naira figure too: past the limit, the run can't be posted.
  const overflowing = [...nets].find(([, n]) => n.abs().gt(MONEY_LIMIT))?.[0]
  const tooLarge =
    units.find((u) => u.tooLarge) ?? units.find((u) => u.currency === overflowing) ?? null
  const moved = units.filter((u) => u.difference !== null && !new Decimal(u.difference).isZero())
  const size = moved.reduce((t, u) => t.plus(new Decimal(u.difference ?? 0).abs()), new Decimal(0))
  const net = [...nets.values()].reduce((t, n) => t.plus(n), new Decimal(0))
  return {
    units,
    rates,
    totals: [...nets].map(([currency, n]) => ({ currency, net: n.toFixed(2) })),
    net: net.toFixed(2),
    changed: moved.length,
    size: size.toFixed(2),
    missing: rates.filter((r) => r.missing).map((r) => r.currency),
    tooLarge,
    unusable: moved.find((u) => u.archived || u.off) ?? null,
    digest: revaluationDigest({
      rates: rates.map((r) => ({ currency: r.currency, chosen: r.chosen })),
      units: units.map((u) => ({ key: u.key, difference: u.difference })),
    }),
  }
}

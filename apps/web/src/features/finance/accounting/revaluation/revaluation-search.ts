import { FX_CURRENCIES, type FxCurrency, isMonthEnd, type RevaluationCompany } from '@vento/shared'
import { dateParam, oneOf, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Revaluation's address (Finance slice 7 plan §7):
 * `/finance/accounting/revaluation?entity=&on=2026-12-31&gbp=<rate id>`. `on` is the month-end
 * (or the books' start) being revalued, left out for the page's own choice; `gbp`, `usd` and
 * `eur` are rates the person picked with **Change** (the others take what is offered), so a
 * refresh, a shared link or `revaluation_changed` keeps them. `sheet=post` opens the post
 * confirmation, `sheet=add&currency=GBP` Add rate for the date, `sheet=run&run=<id>` a posted
 * run's inputs. Hand-written, read in the page's own chunk: the route takes the address as typed.
 */

export const REVALUATION_SHEETS = ['post', 'add', 'run'] as const
export type RevaluationSheet = (typeof REVALUATION_SHEETS)[number]

export type RevaluationSearch = {
  on?: string
  gbp?: string
  usd?: string
  eur?: string
  sheet?: RevaluationSheet
  /** Add rate's currency. */
  currency?: FxCurrency
  /** The run whose inputs show. */
  run?: string
}

/** The address key for a currency's picked rate. */
export const pickKey = (c: FxCurrency) => c.toLowerCase() as Lowercase<FxCurrency>

export function validateRevaluationSearch(search: Record<string, unknown>): RevaluationSearch {
  const sheet = oneOf(search.sheet, REVALUATION_SHEETS)
  const run = uuidParam(search.run)
  const currency = oneOf(search.currency, FX_CURRENCIES)
  // Each sheet needs its own part; a part with no sheet means nothing.
  const usable =
    (sheet === 'run' && run) || (sheet === 'add' && currency) || sheet === 'post'
      ? sheet
      : undefined
  return {
    on: dateParam(search.on),
    gbp: uuidParam(search.gbp),
    usd: uuidParam(search.usd),
    eur: uuidParam(search.eur),
    sheet: usable,
    currency: usable === 'add' ? currency : undefined,
    run: usable === 'run' ? run : undefined,
  }
}

/** The rates the person picked, as the preview and the post take them. */
export function picksOf(s: RevaluationSearch): { currency: FxCurrency; rateId: string }[] {
  return FX_CURRENCIES.flatMap((currency) => {
    const rateId = s[pickKey(currency)]
    return rateId ? [{ currency, rateId }] : []
  })
}

/**
 * The date the page opens on: the address's when it can be revalued (a month-end, or the
 * books' start), else the oldest month-end with no run yet (so months are revalued in order),
 * else the latest. Null when there's nothing to revalue yet.
 */
export function dateOf(
  search: Pick<RevaluationSearch, 'on'>,
  company: Pick<RevaluationCompany, 'dates' | 'startOn'>,
): string | null {
  const on = search.on
  if (on && (isMonthEnd(on) || on === company.startOn)) return on
  return nextToRevalue(company)
}

/** The oldest month-end not revalued yet, else the latest date offered; null with none. */
export function nextToRevalue(company: Pick<RevaluationCompany, 'dates'>): string | null {
  const open = company.dates.filter((d) => d.kind === 'month_end' && !d.lastRun)
  return open.at(-1)?.on ?? company.dates[0]?.on ?? null
}

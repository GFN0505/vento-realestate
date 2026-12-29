import {
  EARLIEST_DATE,
  FX_CURRENCIES,
  FX_RATE_SOURCES,
  type FxCurrency,
  type FxRateSource,
} from '@vento/shared'
import { dateParam, oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * FX rates' address (Finance slice 7 plan §7):
 * `/finance/accounting/fx-rates?currency=GBP&from=2026-12-01&to=2026-12-31&withdrawn=true&page=2`.
 * `sheet=add` opens Add rate over the list (`newCurrency`, `newDate` and `newSource` fill it, as
 * the latest strip's **Add USD rate** and a withdrawal's **Add the right rate** do);
 * `sheet=correct|withdraw&rate=<id>` opens Correct or Withdraw for a rate. Hand-written, read in
 * the page's own chunk: the route takes the address as typed.
 */

export const FX_SHEETS = ['add', 'correct', 'withdraw'] as const
export type FxSheet = (typeof FX_SHEETS)[number]

export type FxSearch = {
  currency?: FxCurrency
  /** Rate date on or after. */
  from?: string
  /** Rate date on or before. */
  to?: string
  /** Show withdrawn rates too. */
  withdrawn?: true
  page?: number
  sheet?: FxSheet
  /** The rate Correct or Withdraw is for. */
  rate?: string
  /** Add rate's currency, date and source, filled in. */
  newCurrency?: FxCurrency
  newDate?: string
  newSource?: FxRateSource
}

const day = (value: unknown) => {
  const date = dateParam(value)
  return date && date >= EARLIEST_DATE ? date : undefined
}

export function validateFxSearch(search: Record<string, unknown>): FxSearch {
  const from = day(search.from)
  const to = day(search.to)
  // A hand-edited period the wrong way round is ignored rather than refused.
  const period = from && to && from > to ? {} : { from, to }
  const sheet = oneOf(search.sheet, FX_SHEETS)
  const rate = uuidParam(search.rate)
  // Correct and Withdraw need a rate; a rate with no sheet means nothing.
  const forRate = sheet === 'correct' || sheet === 'withdraw'
  const adding = sheet === 'add'
  return {
    currency: oneOf(search.currency, FX_CURRENCIES),
    ...period,
    withdrawn: search.withdrawn === true || search.withdrawn === 'true' ? true : undefined,
    page: pageParam(search.page),
    sheet: forRate && !rate ? undefined : sheet,
    rate: forRate ? rate : undefined,
    newCurrency: adding ? oneOf(search.newCurrency, FX_CURRENCIES) : undefined,
    newDate: adding ? day(search.newDate) : undefined,
    newSource: adding ? oneOf(search.newSource, FX_RATE_SOURCES) : undefined,
  }
}

/** Anything narrowing the list. */
export const isFiltered = (s: FxSearch): boolean => Boolean(s.currency || s.from || s.to)

/** The list's part of the address: what the list read depends on. */
export const listOf = (s: FxSearch) => ({
  currency: s.currency,
  from: s.from,
  to: s.to,
  withdrawn: s.withdrawn,
  page: s.page,
})

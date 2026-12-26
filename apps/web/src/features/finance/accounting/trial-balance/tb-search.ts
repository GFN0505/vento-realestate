import { EARLIEST_DATE, lagosTodayIso } from '@vento/shared'
import { dateParam, pageParam } from '@vento/ui/lib/search-params'

/*
 * The trial balance's address (Finance slice 4 plan §7):
 * `/finance/accounting/trial-balance?entity=&asAt=&period=&show=&page=`. The defaults (today,
 * Year to date, accounts with a balance) stay out of it. Hand-written, read in the page's chunk.
 */

export type TbSearch = {
  asAt?: string
  period?: 'month'
  show?: 'all'
  page?: number
}

export function validateTbSearch(search: Record<string, unknown>): TbSearch {
  const asAt = dateParam(search.asAt)
  return {
    asAt: asAt && asAt >= EARLIEST_DATE ? asAt : undefined,
    period: search.period === 'month' ? 'month' : undefined,
    show: search.show === 'all' ? 'all' : undefined,
    page: pageParam(search.page),
  }
}

/** The input the address stands for. */
export function tbInput(entityId: string, search: TbSearch, today = lagosTodayIso()) {
  return {
    entityId,
    asAt: search.asAt ?? today,
    period: search.period ?? ('year' as const),
    show: search.show === 'all' ? ('all' as const) : ('with_balance' as const),
    page: search.page ?? 1,
    pageSize: TB_PAGE_SIZE,
  }
}

/** One page holds every account of a chart we know of. */
export const TB_PAGE_SIZE = 500

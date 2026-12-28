import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'
import { type FxSearch, listOf, validateFxSearch } from './fx-search'

/* FX rates' reads (Finance slice 7 plan §7), shared by the page, its loader and the sheets. */

const STALE_MS = 30_000
export const FX_PAGE_SIZE = 50

export function fxListInput(search: FxSearch) {
  const s = listOf(search)
  return {
    page: s.page ?? 1,
    pageSize: FX_PAGE_SIZE,
    currency: s.currency,
    from: s.from,
    to: s.to,
    withdrawn: s.withdrawn === true,
  }
}

export function fxListQuery(input: ReturnType<typeof fxListInput>) {
  return orpc.accounting.fx.rates.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** What Vento Real Estate offers today per currency (the latest strip). */
export function fxLatestQuery() {
  return orpc.accounting.fx.rates.latest.queryOptions({
    input: {},
    staleTime: STALE_MS,
    retry: 1,
  })
}

/**
 * After any change to a rate: the list, the strip, what Record receipt offers for a day (asked
 * once per sheet, so an open one asks again), and what revaluation and the close checklist's
 * revaluation item would move at it.
 */
export const refreshFx = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.accounting.fx.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.accounting.close.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.finance.receipts.rate.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.finance.receipts.draft.key() }),
  ])

/** Whether any withdrawn rate exists, asked only when the live list is empty and unfiltered. */
export function fxAnyWithdrawnQuery(enabled: boolean) {
  return {
    ...orpc.accounting.fx.rates.list.queryOptions({
      input: { page: 1, pageSize: 1, withdrawn: true },
      staleTime: STALE_MS,
      retry: 1,
    }),
    enabled,
  }
}

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchFx(queryClient: QueryClient, search: Record<string, unknown>) {
  const s = validateFxSearch(search)
  void queryClient.prefetchQuery(fxListQuery(fxListInput(s)))
  void queryClient.prefetchQuery(fxLatestQuery())
}

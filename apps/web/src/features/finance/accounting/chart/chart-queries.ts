import {
  keepPreviousData,
  type QueryClient,
  type QueryFunctionContext,
} from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { client, orpc } from '@/lib/orpc'
import { type ChartSearch, validateChartSearch } from './chart-search'

/* Chart of accounts' reads (Finance slice 2). No copy here: the route's loader imports it. */

/** The API's cap, and the template's ~60 accounts with their bank accounts on one page. */
export const CHART_PAGE_SIZE = 100

type Filters = Omit<ChartSearch, 'sheet' | 'account'> & { entity?: unknown }

export function chartListInput(search: Filters) {
  return {
    page: search.page ?? 1,
    pageSize: CHART_PAGE_SIZE,
    q: search.q,
    class: search.class,
    show: search.show ?? ('active' as const),
    entityId: uuidParam(search.entity),
  }
}

/**
 * When this tab saw the list that copied the template (`setUpNow`), for "Your chart is ready".
 * Kept outside the cache, so a later read (which answers false) can't hide the note.
 */
let readyNoted = false
export const chartReadyNoted = () => readyNoted
export const forgetChartReady = () => {
  readyNoted = false
}

export function chartListQuery(input: ReturnType<typeof chartListInput>) {
  const options = orpc.accounting.chart.list.queryOptions({
    input,
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
  const read = options.queryFn
  return {
    ...options,
    queryFn: async (context: QueryFunctionContext<typeof options.queryKey>) => {
      if (typeof read !== 'function') throw new Error('The chart list has no reader')
      // Never aborted: the first open sets the ledger up on the server whether or not the answer
      // arrives, and only that answer says so. Query aborts a read whose signal was used when
      // the page swaps its observers mid-navigation (hover preload, then the page), which lost
      // the note. `context.signal` is left unread on purpose: reading it is what opts in, and
      // spreading `context` would read it.
      const list = await read({
        client: context.client,
        queryKey: context.queryKey,
        meta: context.meta,
        signal: new AbortController().signal,
      })
      if (list.setUpNow) readyNoted = true
      return list
    },
  }
}

export type ChartCode = { code: string; name: string }

/** Every code in the chart, page after page (the API serves 100 at a time). */
async function readEveryCode(): Promise<ChartCode[]> {
  const input = chartListInput({ show: 'all' })
  const first = await client.accounting.chart.list(input)
  if (first.setUpNow) readyNoted = true
  const pages = Math.ceil(first.total / CHART_PAGE_SIZE)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      client.accounting.chart.list({ ...input, page: i + 2 }),
    ),
  )
  return [first, ...rest].flatMap((list) => list.items.map((a) => ({ code: a.code, name: a.name })))
}

/**
 * Every code in the chart (archived too), for Add account's "6150 is free", however long the
 * chart grows. Under the chart's key, so every change refreshes it; the server still refuses a
 * taken code.
 */
export function chartCodesQuery() {
  return {
    queryKey: [...chartKey(), 'every-code'] as const,
    queryFn: readEveryCode,
    staleTime: 30_000,
    retry: 1,
  }
}

export const chartKey = () => orpc.accounting.chart.key()

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchChart(queryClient: QueryClient, search: Record<string, unknown>) {
  const entity = (search as { entity?: unknown }).entity
  void queryClient.prefetchQuery(
    chartListQuery(chartListInput({ ...validateChartSearch(search), entity })),
  )
}

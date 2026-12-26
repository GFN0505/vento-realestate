import {
  keepPreviousData,
  type QueryClient,
  type QueryFunctionContext,
} from '@tanstack/react-query'
import type { BooksRow, WorkedOutKind } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { noteChartReady } from '../chart/chart-ready'

/*
 * Books settings' and opening balances' reads (Finance slice 3 plan §8). No copy here: the routes'
 * loaders import it.
 */

/** The API's cap: one page of company cards covers every group we know of. */
export const BOOKS_PAGE_SIZE = 50
/** The catch-up's progress is read this often, and only while it runs (plan §8). */
export const CATCH_UP_POLL_MS = 3_000

/** Posting records since the start, not stopped: the page keeps reading its progress. */
export const catchingUp = (b: BooksRow | undefined): boolean =>
  Boolean(b?.catchUp && !b.catchUp.finished && !b.catchUp.stopped)

export function booksListQuery(page = 1) {
  const options = orpc.accounting.books.list.queryOptions({
    input: { page, pageSize: BOOKS_PAGE_SIZE },
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
  const read = options.queryFn
  return {
    ...options,
    // The first read of Accounting copies the chart template: "Your chart is ready" follows it.
    // Never aborted, as the chart's list: only this answer says the copy happened.
    queryFn: async (context: QueryFunctionContext<typeof options.queryKey>) => {
      if (typeof read !== 'function') throw new Error('The books list has no reader')
      const list = await read({
        client: context.client,
        queryKey: context.queryKey,
        meta: context.meta,
        signal: new AbortController().signal,
      })
      noteChartReady(list.setUpNow)
      return list
    },
  }
}

export function booksQuery(entityId: string) {
  return orpc.accounting.books.get.queryOptions({
    input: { entityId },
    staleTime: 10_000,
    retry: 1,
    refetchInterval: (query) => (catchingUp(query.state.data) ? CATCH_UP_POLL_MS : false),
    // A phone in a pocket doesn't need the count; it's read again when the page is seen.
    refetchIntervalInBackground: false,
  })
}

export function openingsQuery(entityId: string) {
  return orpc.accounting.openings.get.queryOptions({
    input: { entityId },
    staleTime: 10_000,
    retry: 1,
  })
}

export const WORKED_OUT_PAGE_SIZE = 25

export function workedOutQuery(entityId: string, kind: WorkedOutKind, page: number) {
  return orpc.accounting.openings.workedOutLines.queryOptions({
    input: { entityId, kind, page, pageSize: WORKED_OUT_PAGE_SIZE },
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export const booksKey = () => orpc.accounting.books.key()
export const openingsKey = () => orpc.accounting.openings.key()

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchBooks(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return void queryClient.prefetchQuery(booksListQuery())
  void queryClient.prefetchQuery(booksQuery(entityId))
  void queryClient.prefetchQuery(openingsQuery(entityId))
}

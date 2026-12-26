import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { isUuid, uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { booksListQuery } from '../books/books-queries'
import { type JournalsSearch, validateJournalsSearch } from './journals-search'

/*
 * Journals' and each entry's reads (Finance slice 4 plan §7), shared by the list, the entry and
 * ⌘K. No zod and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
export const JOURNALS_PAGE_SIZE = 50
/** The API's cap: the opening entry can hold 10,000+ lines. */
export const ENTRY_LINES_PAGE_SIZE = 100

export function journalsListInput(entityId: string, search: JournalsSearch) {
  return {
    entityId,
    // On the drafts chips the page is theirs; the posted list behind them stays on its first.
    page: search.drafts ? 1 : (search.page ?? 1),
    pageSize: JOURNALS_PAGE_SIZE,
    from: search.from,
    to: search.to,
    source: search.source,
    q: search.q,
    sort: search.sort ?? ('date' as const),
  }
}

export function journalsListQuery(input: ReturnType<typeof journalsListInput>) {
  return orpc.accounting.journals.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function entryQuery(id: string) {
  return orpc.accounting.journals.get.queryOptions({
    input: { id },
    staleTime: STALE_MS,
    retry: 1,
  })
}

export function entryLinesQuery(id: string, page: number) {
  return orpc.accounting.journals.lines.queryOptions({
    input: { id, page, pageSize: ENTRY_LINES_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** The Drafts and Waiting for approval chips (slice 5): newest change first, 50 a page. */
export const DRAFTS_PAGE_SIZE = 50

export function draftsListQuery(entityId: string, status: 'draft' | 'sent', page: number) {
  return orpc.accounting.journals.drafts.list.queryOptions({
    input: { entityId, status, page, pageSize: DRAFTS_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** Both chips' counts, read beside the posted list: one row, the counts are what's wanted. */
export function draftCountsQuery(entityId: string) {
  return orpc.accounting.journals.drafts.list.queryOptions({
    input: { entityId, page: 1, pageSize: 1 },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** A draft for the Manual journal sheet, with what would stop it being sent. */
export function draftQuery(id: string) {
  return orpc.accounting.journals.drafts.get.queryOptions({
    input: { id },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** Every draft read: a save, send or discard refreshes the chips and the tables. */
export const draftsKey = () => orpc.accounting.journals.drafts.key()

/** Every ledger read: refreshed together when the books move (a catch-up finishing). */
export const journalsKey = () => orpc.accounting.journals.key()

/**
 * Not awaited: the skeleton shows at once; a failure shows Try again in place. With no company
 * in the address the page may be Pick a company (or a member's only company, which the page
 * reads itself), so the company cards are read. A hover (`preload`) reads only the entry, not
 * its lines: running a pointer down the list mustn't spend the 120-a-minute read limit.
 */
export function prefetchJournals(
  queryClient: QueryClient,
  entryId: string | undefined,
  search: Record<string, unknown>,
  preload = false,
) {
  if (entryId !== undefined) {
    if (!isUuid(entryId)) return
    void queryClient.prefetchQuery(entryQuery(entryId))
    if (preload) return
    const s = validateJournalsSearch(search)
    void queryClient.prefetchQuery(entryLinesQuery(entryId, s.page ?? 1))
    return
  }
  const s = validateJournalsSearch(search)
  // The sheet's draft beside the list, never after it.
  if (s.journal && s.journal !== 'new') void queryClient.prefetchQuery(draftQuery(s.journal))
  const entityId = uuidParam(search.entity)
  if (!entityId) return void queryClient.prefetchQuery(booksListQuery())
  void queryClient.prefetchQuery(journalsListQuery(journalsListInput(entityId, s)))
  void queryClient.prefetchQuery(draftCountsQuery(entityId))
  if (s.drafts) void queryClient.prefetchQuery(draftsListQuery(entityId, s.drafts, s.page ?? 1))
}

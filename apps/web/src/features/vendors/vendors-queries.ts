import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'
import { type VendorsSearch, validateVendorsSearch } from './vendors-search'

/*
 * Vendors' reads, shared by the pages, the sheets, the quote sheet's picker and ⌘K. No zod and
 * no copy here: the routes' loaders import it.
 */

const STALE_MS = 30_000
export const VENDORS_PAGE_SIZE = 25

export function vendorsListInput(
  search: Pick<VendorsSearch, 'q' | 'role' | 'registration' | 'archived' | 'page'>,
) {
  return {
    page: search.page ?? 1,
    pageSize: VENDORS_PAGE_SIZE,
    search: search.q,
    role: search.role,
    registration: search.registration,
    archived: search.archived === true,
  }
}

export function vendorsListQuery(input: ReturnType<typeof vendorsListInput>) {
  return orpc.projects.vendors.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** One count for the page's line: every live vendor, or those whose registration needs a look. */
export function vendorsCountQuery(registration?: 'expiring' | 'expired') {
  return orpc.projects.vendors.list.queryOptions({
    input: { page: 1, pageSize: 1, registration, archived: false },
    staleTime: STALE_MS,
    retry: 1,
    select: (data) => data.total,
  })
}

/** The list and the line's three counts, side by side (never one after another). */
export function prefetchVendors(queryClient: QueryClient, search: Record<string, unknown>): void {
  void queryClient.prefetchQuery(vendorsListQuery(vendorsListInput(validateVendorsSearch(search))))
  for (const registration of [undefined, 'expiring', 'expired'] as const) {
    void queryClient.prefetchQuery(vendorsCountQuery(registration))
  }
}

export function vendorQuery(id: string) {
  return orpc.projects.vendors.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

/** Live vendors by name, for pickers (Add quote now, purchase orders later) and ⌘K. */
export function vendorOptionsQuery(search: string, pageSize = 8) {
  return orpc.projects.vendors.options.queryOptions({
    input: { search: search || undefined, page: 1, pageSize },
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  })
}

/** After any vendor write: the list, its counts, every profile and the pickers. */
export function invalidateVendors(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: orpc.projects.vendors.key() })
}

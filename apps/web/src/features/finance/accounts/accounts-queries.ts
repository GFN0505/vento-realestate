import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'

/* Bank accounts' reads: the page, the Record receipt sheet's hint and ⌘K. No zod, no copy. */

/** Every account of the viewer's companies fits one page (a company has a handful). */
export const ACCOUNTS_PAGE_SIZE = 100

type Search = { archived?: unknown; entity?: unknown }

export function accountsInput(search: Search) {
  return {
    page: 1,
    pageSize: ACCOUNTS_PAGE_SIZE,
    archived: search.archived === 1 || search.archived === '1',
    entityId: uuidParam(search.entity),
  }
}

export function accountsQuery(input: ReturnType<typeof accountsInput>) {
  return orpc.finance.collectionAccounts.list.queryOptions({
    input,
    staleTime: 30_000,
    retry: 1,
  })
}

export const accountsKey = () => orpc.finance.collectionAccounts.key()

/** Not awaited: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchAccounts(queryClient: QueryClient, search: Record<string, unknown>) {
  void queryClient.prefetchQuery(accountsQuery(accountsInput(search)))
}

/**
 * Each account's ledger balance (Finance slice 4, decision 0073), read after the cards so they
 * never wait on it. Ids sorted, so the same accounts share one read.
 */
export function balancesQuery(ids: readonly string[]) {
  return orpc.finance.collectionAccounts.balances.queryOptions({
    input: { ids: [...ids].sort() },
    staleTime: 30_000,
    retry: 1,
  })
}

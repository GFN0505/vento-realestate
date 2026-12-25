import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { booksListQuery } from '../books/books-queries'
import { ledgerAccountsQuery } from './ledger-accounts'
import { ledgerPeriod, validateLedgerSearch } from './ledger-search'

/* The account ledger's reads (plan §7), shared by the page and its loader. No zod, no copy. */

export const LEDGER_PAGE_SIZE = 50

type Period = { from: string; to: string }

export function ledgerInput(entityId: string, accountId: string, period: Period, page = 1) {
  return { entityId, accountId, from: period.from, to: period.to, page, pageSize: LEDGER_PAGE_SIZE }
}

export function ledgerQuery(input: ReturnType<typeof ledgerInput>) {
  return orpc.accounting.ledger.accountLines.queryOptions({
    input,
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** The page a line count ends on: Latest. */
export const lastPage = (total: number) => Math.max(1, Math.ceil(total / LEDGER_PAGE_SIZE))

/**
 * Not awaited: the skeleton shows at once. With no company in the address the page may be Pick a
 * company, so the company cards are read; with one, its accounts and the picked account's page.
 */
export function prefetchLedger(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return void queryClient.prefetchQuery(booksListQuery())
  void queryClient.prefetchQuery(ledgerAccountsQuery(entityId))
  const s = validateLedgerSearch(search)
  if (!s.account) return
  void queryClient.prefetchQuery(
    ledgerQuery(ledgerInput(entityId, s.account, ledgerPeriod(s), s.page)),
  )
}

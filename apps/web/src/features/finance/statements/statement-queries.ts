import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { StatementTab } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { moneyKeys } from '../receipts/receipts-queries'

/*
 * The bank statement screens' reads (Finance slice 14 plan §4). No copy here: the routes' loaders
 * import it. Lines are read 25 a page, in date order.
 */

const STALE_MS = 30_000
export const LINES_PAGE_SIZE = 25

export const statementQuery = (id: string) =>
  orpc.statements.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })

export function statementLinesQuery(statementId: string, tab: StatementTab, page = 1) {
  return orpc.statements.lines.queryOptions({
    input: { statementId, tab, page, pageSize: LINES_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export const statementListQuery = (collectionAccountId: string) =>
  orpc.statements.list.queryOptions({
    input: { collectionAccountId, page: 1, pageSize: 25 },
    staleTime: STALE_MS,
    retry: 1,
  })

/** Each bank account's latest statement and its balance check (the Bank accounts card). */
export const latestStatementsQuery = (entityId: string | undefined) =>
  orpc.statements.latest.queryOptions({
    input: entityId ? { entityId } : {},
    staleTime: STALE_MS,
    retry: 1,
  })

export const statementPreviewQuery = (jobId: string) =>
  orpc.statements.preview.queryOptions({ input: { jobId }, staleTime: Infinity, retry: 1 })

/** Unmatched money in → Bank statements: credits the rules couldn't place, oldest first. */
export const LINES_QUEUE_SIZE = 25

export function linesQueueQuery(entity: string | undefined, matched: boolean, page = 1) {
  return orpc.statements.unmatched.queryOptions({
    input: {
      entityId: uuidParam(entity),
      status: matched ? 'matched' : 'open',
      page,
      pageSize: LINES_QUEUE_SIZE,
    },
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** Not awaited by the loader: the skeleton shows at once. */
export function prefetchLinesQueue(
  queryClient: QueryClient,
  entity: string | undefined,
  matched: boolean,
  page?: number,
) {
  void queryClient.prefetchQuery(linesQueueQuery(entity, matched, page))
}

/** Not awaited by the loader: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchStatement(
  queryClient: QueryClient,
  id: string,
  tab: StatementTab,
  page?: number,
) {
  void queryClient.prefetchQuery(statementQuery(id))
  void queryClient.prefetchQuery(statementLinesQuery(id, tab, page))
}

/**
 * After a match, a link, a bank item or an undo: the statement, its lines, the queue, the
 * receipts, the ledger and the checklist.
 */
export async function refreshStatements(queryClient: QueryClient) {
  await Promise.all(
    [
      orpc.statements.key(),
      orpc.paystack.key(),
      orpc.checklist.key(),
      orpc.accounting.key(),
      ...moneyKeys(),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  )
}

import { ORPCError } from '@orpc/client'
import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { client, orpc } from '@/lib/orpc'
import { invalidateSales } from '../units/units-queries'

/*
 * The sales register import's reads. The counts come from `check` (rate-limited, so read once per
 * job and then kept current from every fix's answer); the preview from `rows`, 50 a page.
 */

export const PREVIEW_PAGE_SIZE = 50

const isRateLimited = (error: unknown) =>
  error instanceof ORPCError && error.code === 'TOO_MANY_REQUESTS'

/**
 * The server's Retry-After, else 1, 2, 4 seconds. send-rows has the same rule; importing it here
 * would split it into a chunk of its own, whose name Home's first load would carry.
 */
function waitAfter(error: unknown, attempt: number): number {
  const after = (error as ORPCError<string, { retryAfterSeconds?: unknown }>).data
    ?.retryAfterSeconds
  return typeof after === 'number' && after > 0 ? Math.min(after, 60) * 1000 : 1000 * 2 ** attempt
}

export function registerCountsQuery(jobId: string) {
  return {
    queryKey: ['register-import', jobId, 'counts'] as const,
    queryFn: () => client.sales.registerImport.check({ jobId }),
    staleTime: Number.POSITIVE_INFINITY,
    // Only "too many requests" is tried again (a reload during a burst of fixes), after the
    // server's wait: the job is still loading, not gone. Anything else is said at once.
    retry: (failures: number, error: unknown) => failures < 3 && isRateLimited(error),
    retryDelay: (attempt: number, error: unknown) => waitAfter(error, attempt),
  }
}

export function registerRowsQuery(jobId: string, onlyErrors: boolean, page: number) {
  return orpc.sales.registerImport.rows.queryOptions({
    input: {
      jobId,
      filter: onlyErrors ? 'needs_fix' : 'all',
      page,
      pageSize: PREVIEW_PAGE_SIZE,
    },
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export const registerRowsKey = (jobId: string) =>
  orpc.sales.registerImport.rows.key({ input: { jobId } })

/** The project's imports, newest first (the history, and a finished job's summary). */
export function registerImportsQuery(projectId: string) {
  return orpc.sales.registerImport.list.queryOptions({
    input: { projectId, page: 1, pageSize: 20 },
    staleTime: 30_000,
    retry: 1,
  })
}

/** Every project's import history. */
export const registerImportsKey = () => orpc.sales.registerImport.list.key()

/**
 * After Import, Undo or a discard: all of Sales (units, the grid, sales, buyers, Home) and what
 * reads units elsewhere, then the history (Sales' key covers it; named so it never drifts).
 */
export function refreshAfterRegister(queryClient: QueryClient): void {
  invalidateSales(queryClient)
  void queryClient.invalidateQueries({ queryKey: registerImportsKey() })
  // Payments read the opening line, and Finance's lists the sales.
  void queryClient.invalidateQueries({ queryKey: orpc.finance.key() })
}

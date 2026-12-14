import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { client, orpc } from '@/lib/orpc'

/*
 * The sales register import's reads. The counts come from `check` (rate-limited, so read once per
 * job and then kept current from every fix's answer); the preview from `rows`, 50 a page.
 */

export const PREVIEW_PAGE_SIZE = 50

export function registerCountsQuery(jobId: string) {
  return {
    queryKey: ['register-import', jobId, 'counts'] as const,
    queryFn: () => client.sales.registerImport.check({ jobId }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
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

/** After Import, Undo or a discard: units, sales, buyers, payments and the history. */
export function refreshAfterRegister(queryClient: QueryClient): void {
  for (const key of [
    orpc.sales.registerImport.list.key(),
    orpc.sales.units.key(),
    orpc.sales.unitTypes.key(),
    orpc.sales.subscriptions.key(),
    orpc.sales.buyers.key(),
    orpc.sales.home.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey: key })
  }
}

import { keepPreviousData } from '@tanstack/react-query'
import { client, orpc } from '@/lib/orpc'

/*
 * The staged import's reads. The counts come from `check` (rate-limited, so read once per job and
 * then kept up to date from every fix's answer) and the preview from `rows`, 50 a page.
 */

export const PREVIEW_PAGE_SIZE = 50

export function importCountsQuery(jobId: string) {
  return {
    queryKey: ['boq-import', jobId, 'counts'] as const,
    queryFn: () => client.projects.boqImport.check({ jobId }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  }
}

export function importRowsQuery(jobId: string, onlyErrors: boolean, page: number) {
  return orpc.projects.boqImport.rows.queryOptions({
    input: { jobId, status: onlyErrors ? 'needs_fix' : 'all', page, pageSize: PREVIEW_PAGE_SIZE },
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** The project's imports (the history sheet, and a finished job's summary). */
export function importsQuery(projectId: string) {
  return orpc.projects.boqImport.list.queryOptions({
    input: { projectId, page: 1, pageSize: 20 },
    staleTime: 30_000,
    retry: 1,
  })
}

/** Your own waiting imports on every project in your scope (the way out of too_many_imports). */
export function waitingImportsQuery() {
  return orpc.projects.boqImport.waiting.queryOptions({
    input: { page: 1, pageSize: 20 },
    staleTime: 10_000,
    retry: 1,
  })
}

/** The phases an import added to, kept from its counts at commit for the summary. */
export const importedPhasesKey = (jobId: string) => ['boq-import', jobId, 'phases'] as const

/** The reads that say what the job in the address is (features/import/use-job-state.ts). */
export const jobQueries = (projectId: string, job: string | undefined) => ({
  counts: importCountsQuery(job ?? ''),
  waiting: waitingImportsQuery(),
  history: importsQuery(projectId),
})

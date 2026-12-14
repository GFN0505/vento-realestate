import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { APPLICATION_LIST_SORTS } from '@vento/shared'
import { orpc } from '@/lib/orpc'
import { uuidParam } from '@/lib/search-params'
import { type ApplicationsSearch, validateApplicationsSearch } from './applications-search'

/*
 * Applications' reads, shared by the list, the Send sheet, the Buyers tab's count and the
 * settings page's company. No zod and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
export const APPLICATIONS_PAGE_SIZE = 50

type Shell = { entity?: string; project?: string }

export function applicationsListInput(search: ApplicationsSearch & Shell) {
  // To review is a queue: the longest waiting first, unless the address says otherwise.
  const queue = search.chip === 'to_review' && !search.sort
  const sort: (typeof APPLICATION_LIST_SORTS)[number] = queue
    ? 'submitted'
    : (search.sort ?? 'sent')
  return {
    page: search.page ?? 1,
    pageSize: APPLICATIONS_PAGE_SIZE,
    chip: search.chip,
    q: search.q,
    projectId: uuidParam(search.project),
    entityId: uuidParam(search.entity),
    sort,
    dir: search.dir ?? (sort === 'applicant' || queue ? ('asc' as const) : ('desc' as const)),
  }
}

export function applicationsListQuery(input: ReturnType<typeof applicationsListInput>) {
  return orpc.sales.applications.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/**
 * The "Applications 2" count on the Buyers tab, for the shell's company and project as the page
 * line counts them. The list has no count-only read yet, so this asks for one row (follow-up).
 */
export function toReviewQuery(shell: Shell) {
  return orpc.sales.applications.list.queryOptions({
    input: {
      page: 1,
      pageSize: 1,
      entityId: uuidParam(shell.entity),
      projectId: uuidParam(shell.project),
      sort: 'sent',
      dir: 'desc',
    },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** A company's form options (the Send sheet's warning, the settings page). */
export function applicationFormQuery(entityId: string) {
  return orpc.sales.applicationForm.get.queryOptions({
    input: { entityId },
    staleTime: 60_000,
    retry: 1,
  })
}

export function prefetchApplications(queryClient: QueryClient, search: Record<string, unknown>) {
  const shell = search as Shell
  void queryClient.prefetchQuery(
    applicationsListQuery(
      applicationsListInput({ ...validateApplicationsSearch(search), ...shell }),
    ),
  )
}

/** After a send, resend or withdraw: the list, its counts and Home. */
export function invalidateApplications(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: orpc.sales.applications.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.sales.home.key() })
}

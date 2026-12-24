import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { orpc } from '@/lib/orpc'
import { type OwedSearch, validateOwedSearch } from './owed-search'

/*
 * Buyers who owe's read (Finance slice 1). No zod and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
/** 25 a page keeps the answer well under the API's 50 KB budget (plan §6). */
export const OWED_PAGE_SIZE = 25

type Shell = { entity?: string; project?: string }

/**
 * The list's input. `projects`: whether the member can view Projects; without it the project
 * filter isn't shown, so a `?project=` left in the address mustn't narrow the list.
 */
export function owedListInput(
  search: Omit<OwedSearch, 'sheet' | 'sale'> & Shell,
  projects: boolean,
) {
  return {
    page: search.page ?? 1,
    pageSize: OWED_PAGE_SIZE,
    q: search.q,
    show: search.show ?? ('all' as const),
    sort: search.sort ?? ('oldest' as const),
    entityId: uuidParam(search.entity),
    projectId: projects ? uuidParam(search.project) : undefined,
  }
}

export function owedListQuery(input: ReturnType<typeof owedListInput>) {
  return orpc.finance.owed.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function prefetchOwed(queryClient: QueryClient, search: Record<string, unknown>) {
  const shell = search as Shell
  const access = effectiveAccessFrom(queryClient)
  const projects = access !== null && canViewModule(access, 'projects')
  void queryClient.prefetchQuery(
    owedListQuery(owedListInput({ ...validateOwedSearch(search), ...shell }, projects)),
  )
}

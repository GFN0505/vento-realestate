import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { BOQ_PAGE_SIZE } from '@vento/shared'
import { orpc } from '@/lib/orpc'
import { invalidateProject } from '../projects-queries'

/*
 * The BoQ and Budget vs actual tabs' reads. A BoQ write moves the phase budgets, the project's
 * weighted %, Home's panel and the rates page's BoQ figures, so it refreshes all of them.
 */

const STALE_MS = 30_000

export type BoqPage = { projectId: string; phaseId?: string; search?: string; page: number }

export function boqListQuery({ projectId, phaseId, search, page }: BoqPage) {
  return orpc.projects.boq.list.queryOptions({
    input: { projectId, phaseId, search, page, pageSize: BOQ_PAGE_SIZE },
    staleTime: STALE_MS,
    // One quiet retry, then "The BoQ couldn't load" with Try again.
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** One item by id, on any page or phase (a shared link, Check the latest). */
export function boqItemQuery(id: string) {
  return orpc.projects.boq.getItem.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

export function budgetQuery(projectId: string) {
  return orpc.projects.budget.get.queryOptions({
    input: { projectId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** After any BoQ or budget write on a project. */
export function invalidateCosts(queryClient: QueryClient, projectId: string): void {
  void queryClient.invalidateQueries({
    queryKey: orpc.projects.boq.list.key({ input: { projectId } }),
  })
  // One item by id (its sheet): a second save or a removal must send the new version.
  void queryClient.invalidateQueries({ queryKey: orpc.projects.boq.getItem.key() })
  void queryClient.invalidateQueries({ queryKey: budgetQuery(projectId).queryKey })
  // The rates page's BoQ rate and a material's effect read the BoQ.
  void queryClient.invalidateQueries({ queryKey: orpc.projects.materials.key() })
  invalidateProject(queryClient, projectId)
}

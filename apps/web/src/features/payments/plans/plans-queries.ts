import { keepPreviousData } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'

/*
 * Payment plans' reads. At most 20 live plans, so one page holds them all; retired ones past 100
 * are rare enough to stop there. No copy and no zod here: the route's loader imports it.
 */

export const PLANS_PAGE_SIZE = 100

export function plansQuery(status: 'live' | 'retired') {
  return orpc.sales.planTemplates.list.queryOptions({
    input: { status, page: 1, pageSize: PLANS_PAGE_SIZE },
    staleTime: 30_000,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export const plansKey = () => orpc.sales.planTemplates.key()

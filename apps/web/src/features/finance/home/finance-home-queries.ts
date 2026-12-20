import { orpc } from '@/lib/orpc'

/** Finance home's one read: Overdue, Collected this month and the refunds to pay, in scope. */
export function financeHomeQuery(entityId: string | undefined, projectId: string | undefined) {
  return orpc.finance.home.queryOptions({
    input: { entityId, projectId },
    staleTime: 30_000,
    retry: 1,
  })
}

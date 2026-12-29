import { useQuery } from '@tanstack/react-query'
import { type AccountRow, BILL_ACCOUNT_SUBTYPES } from '@vento/shared'
import { projectOptionsQuery, projectQuery } from '@/features/projects/projects-queries'
import { orpc } from '@/lib/orpc'

/*
 * What free lines pick from (plan rule 6): the company's projects, a project's phases, and the
 * accounts a bill can post to in the company. The server checks the same and refuses the rest.
 */

const allowedSubtypes: readonly string[] = BILL_ACCOUNT_SUBTYPES

/** Expense accounts, prepayments, land held, fixed assets and property under development. */
export function billAccountAllowed(a: AccountRow, entityId: string): boolean {
  return (
    !a.archived &&
    !a.isControl &&
    !a.underControl &&
    !a.off.includes(entityId) &&
    !a.roles.includes('accumulated_depreciation') &&
    (a.class === 'expense' || allowedSubtypes.includes(a.subtype))
  )
}

/** Property under development is always a project's cost, whatever the account requires. */
export const accountNeedsProject = (a: AccountRow): boolean =>
  a.requiredDimensions.includes('project') || a.subtype === 'property_under_development'

function chartQuery(entityId: string, cls: 'asset' | 'expense', enabled: boolean) {
  return {
    ...orpc.accounting.chart.list.queryOptions({
      input: { entityId, class: cls, page: 1, pageSize: 100, show: 'active' as const },
      staleTime: 5 * 60_000,
      retry: 1,
    }),
    enabled,
  }
}

/** The company's bill accounts by code; only read once an Account line is added. */
export function useBillAccounts(entityId: string, enabled: boolean) {
  const assets = useQuery(chartQuery(entityId, 'asset', enabled))
  const expenses = useQuery(chartQuery(entityId, 'expense', enabled))
  const items = [...(assets.data?.items ?? []), ...(expenses.data?.items ?? [])]
    .filter((a) => billAccountAllowed(a, entityId))
    .sort((a, b) => a.code.localeCompare(b.code))
  return {
    items,
    pending: assets.isPending || expenses.isPending,
    error: assets.isError || expenses.isError,
    retry: () => {
      if (assets.isError) void assets.refetch()
      if (expenses.isError) void expenses.refetch()
    },
  }
}

export function useCompanyProjects(entityId: string, enabled: boolean) {
  return useQuery({ ...projectOptionsQuery(entityId), enabled })
}

/** A project's phases, for a project-cost line. */
export function useProjectPhases(projectId: string) {
  const query = useQuery({ ...projectQuery(projectId), enabled: projectId !== '' })
  return { phases: query.data?.phases ?? [], pending: query.isPending && projectId !== '' }
}

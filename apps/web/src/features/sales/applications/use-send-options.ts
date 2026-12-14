import { useQuery } from '@tanstack/react-query'
import type { UnitRow } from '@vento/shared'
import { orpc } from '@/lib/orpc'
import { applicationFormQuery } from './applications-queries'

/** The most units the picker lists; past it, the home types still cover every unit. */
const UNITS_LISTED = 100

export type InterestOption = { value: string; label: string }

/**
 * What the price sheet would offer (decision 0044): available, priced and not on blocked land.
 * The server checks again on send (BAD_REQUEST `interest_invalid`).
 */
const sellable = (u: UnitRow) => u.status === 'available' && u.listPrice !== null && !u.blocked

/** The home types with a sellable unit, then the units, as the "Interested in" options. */
export function interestOptions(units: readonly UnitRow[]): {
  types: InterestOption[]
  units: InterestOption[]
} {
  const open = units.filter(sellable)
  const types = new Map<string, { name: string; count: number }>()
  for (const u of open) {
    const t = types.get(u.type.id)
    types.set(u.type.id, { name: u.type.name, count: (t?.count ?? 0) + 1 })
  }
  return {
    types: [...types.entries()]
      .sort(([, a], [, b]) => a.name.localeCompare(b.name))
      .map(([id, t]) => ({ value: `type:${id}`, label: `${t.name} · ${t.count} available` })),
    units: open.map((u) => ({ value: `unit:${u.id}`, label: `${u.number} · ${u.type.name}` })),
  }
}

/**
 * The Send sheet's choices for one project: its sellable units and types, the plans it offers,
 * and its company's form (for the default-wording warning). Nothing is read without a project.
 */
export function useSendOptions(projectId: string, entityId: string | undefined) {
  const enabled = projectId !== ''
  const units = useQuery({
    ...orpc.sales.units.list.queryOptions({
      input: {
        projectId,
        status: 'available',
        page: 1,
        pageSize: UNITS_LISTED,
        sort: 'number',
        dir: 'asc',
      },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled,
  })
  const plans = useQuery({
    ...orpc.sales.planTemplates.forProject.queryOptions({
      input: { projectId },
      staleTime: 60_000,
      retry: 1,
    }),
    enabled,
  })
  const form = useQuery({ ...applicationFormQuery(entityId ?? ''), enabled: Boolean(entityId) })
  return {
    interest: units.data ? interestOptions(units.data.items) : null,
    interestFailed: units.isError,
    plans: plans.data?.templates ?? null,
    plansFailed: plans.isError,
    form: form.data ?? null,
    retry: () => {
      if (units.isError) void units.refetch()
      if (plans.isError) void plans.refetch()
    },
  }
}

import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { GRID_PAGE_SIZE } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import type { UnitsSearch } from './units-search'

/*
 * Sales' reads (slice 1), shared by the Units page, the project's Units tab, the sheets, the
 * price lists, Home and ⌘K. No zod and no copy here: the routes' loaders import it.
 */

const STALE_MS = 30_000
/** The approval action a price list goes through (decision 0040). */
export const PRICE_LIST_APPROVE = 'sales.price_list.approve'
export const UNITS_LIST_PAGE_SIZE = 50
export const UNIT_ACTIVITY_PAGE_SIZE = 25

/**
 * One project's units by block, up to 300 a page. Unfiltered: the Type and Status chips dim
 * tiles in place (DESIGN-NOTES), so every block keeps its shape.
 */
export function gridQuery(projectId: string, page = 1) {
  return orpc.sales.units.grid.queryOptions({
    input: { projectId, page, pageSize: GRID_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

type ListInput = Parameters<typeof orpc.sales.units.list.queryOptions>[0]['input']

export function unitsListQuery(input: NonNullable<ListInput>) {
  return orpc.sales.units.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** The List view's read from its address and the shell's company and project. */
export function unitsPageInput(search: UnitsSearch & { entity?: string; project?: string }) {
  return {
    projectId: uuidParam(search.project),
    entityId: uuidParam(search.entity),
    typeId: search.type,
    status: search.status,
    q: search.q,
    sort: search.sort ?? 'number',
    dir: search.dir ?? 'asc',
    page: search.page ?? 1,
    pageSize: UNITS_LIST_PAGE_SIZE,
  } as const
}

export function unitQuery(id: string) {
  return orpc.sales.units.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

export function unitActivityQuery(id: string, page = 1) {
  return orpc.sales.units.activity.queryOptions({
    input: { id, page, pageSize: UNIT_ACTIVITY_PAGE_SIZE },
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  })
}

/** A project's types A–Z with their unit counts (Add units, Edit unit, Unit types). */
export function unitTypesQuery(projectId: string) {
  return orpc.sales.unitTypes.list.queryOptions({
    input: { projectId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/** *Units available* and *Availability* (Home), and the Units page's project cards. */
export function salesHomeQuery(entityId: string | undefined, projectId?: string) {
  return orpc.sales.home.queryOptions({
    input: { entityId, projectId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

export function priceOverviewQuery(projectId: string) {
  return orpc.sales.priceLists.overview.queryOptions({
    input: { projectId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

export function priceListQuery(id: string) {
  return orpc.sales.priceLists.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

export function salesSettingsQuery() {
  return orpc.sales.settings.get.queryOptions({ input: {}, staleTime: STALE_MS, retry: 1 })
}

/**
 * After any Sales write: Sales' reads, and what reads units elsewhere (the project's "Units 60",
 * Land & legal's blocked units, the setup checklist).
 */
export function invalidateSales(queryClient: QueryClient): void {
  for (const queryKey of [
    orpc.sales.key(),
    orpc.projects.get.key(),
    orpc.projects.activity.key(),
    orpc.land.home.key(),
    orpc.checklist.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
  // The grid's tiles refresh even while a unit's page covers them (PR 6 review: a hold or
  // release shows on the tile the moment you're back).
  void queryClient.invalidateQueries({ queryKey: orpc.sales.units.grid.key(), refetchType: 'all' })
}

/** The Units route's loader: the grid of the chosen project, the list, or the project cards. */
export function prefetchUnits(
  queryClient: QueryClient,
  search: UnitsSearch & { entity?: string; project?: string },
): void {
  const input = unitsPageInput(search)
  if (search.view === 'list') void queryClient.prefetchQuery(unitsListQuery(input))
  else if (input.projectId) void queryClient.prefetchQuery(gridQuery(input.projectId, input.page))
  else void queryClient.prefetchQuery(salesHomeQuery(input.entityId))
  if (search.unit) void queryClient.prefetchQuery(unitQuery(search.unit))
}

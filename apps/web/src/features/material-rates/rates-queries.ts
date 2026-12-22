import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'
import type { RatesSearch } from './rates-search'

/*
 * Material rates' reads, shared by the page, its sheets, the BoQ item sheet's material picker
 * and ⌘K. No zod and no copy here: the route's loader imports it.
 */

const STALE_MS = 30_000
export const RATES_PAGE_SIZE = 25
export const HISTORY_PAGE_SIZE = 10

export function ratesListInput(search: Omit<RatesSearch, 'material' | 'sheet'>) {
  return {
    page: search.page ?? 1,
    pageSize: RATES_PAGE_SIZE,
    search: search.q,
    group: search.group,
    archived: search.archived === true,
  }
}

export function materialsListQuery(input: ReturnType<typeof ratesListInput>) {
  return orpc.projects.materials.list.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function materialQuery(id: string) {
  return orpc.projects.materials.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

export function rateHistoryQuery(materialId: string, page: number) {
  return orpc.projects.rates.list.queryOptions({
    input: { materialId, page, pageSize: HISTORY_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

/** Non-archived materials by name; `unit` narrows to one unit (the BoQ item sheet). */
export function materialOptionsQuery(search: string, unit?: string) {
  return orpc.projects.materials.options.queryOptions({
    input: { search: search || undefined, unit: unit || undefined, page: 1, pageSize: 8 },
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  })
}

/** After a material or rate write: the library, a material's sheet, and the BoQ's latest prices. */
export function invalidateRates(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: orpc.projects.materials.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.projects.rates.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.projects.boq.key() })
}

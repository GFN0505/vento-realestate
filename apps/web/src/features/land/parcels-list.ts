import type { ListParcelsInput } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import type { ParcelsSearch, ParcelsSort } from './parcels-search'

/*
 * What the parcels list does with its address: the request, the filtered state, sorting and
 * where a row goes. Apart from parcels-search.ts, whose parser is in the entry bundle (route
 * search validation runs there), so none of this reaches Home's first load.
 */

export const PARCELS_PAGE_SIZE = 25

/** What the list request sends for an address: 25 a page, within the switcher's company. */
export function parcelsListInput(search: ParcelsSearch): ListParcelsInput {
  return {
    q: search.q,
    filter: search.filter ?? 'all',
    sort: search.sort ?? 'name',
    dir: search.dir ?? 'asc',
    page: search.page ?? 1,
    pageSize: PARCELS_PAGE_SIZE,
    entityId: uuidParam(search.entity),
  }
}

/** Any filter or search narrowing the list (the filtered-empty state, and Clear filters). */
export function isFiltered(search: ParcelsSearch): boolean {
  return Boolean(search.q || search.filter)
}

/** Clicking a sortable column: a new column starts ascending, the same one flips. */
export function nextSort(
  search: ParcelsSearch,
  column: ParcelsSort,
): Pick<ParcelsSearch, 'sort' | 'dir' | 'page'> {
  const current = search.sort ?? 'name'
  const dir = current === column && search.dir !== 'desc' ? 'desc' : undefined
  return { sort: column === 'name' ? undefined : column, dir, page: undefined }
}

/** Where a row goes: the parcel, or straight into its Add encumbrance while picking for one. */
export const rowSearch = (search: ParcelsSearch) =>
  search.pick === 'encumbrance' ? { sheet: 'encumbrance' as const } : {}

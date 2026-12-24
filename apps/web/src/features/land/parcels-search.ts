import type { ListParcelsInput } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The parcels list address: `/land?filter=titled&q=lekki&sort=size&dir=desc&page=2&sheet=add`,
 * and the map: `/land?view=map&sel=<parcel id>` (filters, `q` and `entity` apply to both).
 * Hand-written, not zod: route search validation runs in the entry bundle, so the lists below
 * mirror the shared enums (the `satisfies` checks keep them in step). Only the parser lives here;
 * what the list does with an address is in parcels-list.ts, which rides the list's chunk.
 */

type Filter = ListParcelsInput['filter']
type Sort = ListParcelsInput['sort']

/** "All" is the bare address. */
export const PARCEL_FILTER_VALUES = [
  'titled',
  'in_progress',
  'encumbered',
  'blocked',
  'archived',
] as const satisfies readonly Filter[]
export const PARCEL_SORT_VALUES = [
  'name',
  'reference',
  'size',
  'updated',
] as const satisfies readonly Sort[]

export type ParcelsFilter = (typeof PARCEL_FILTER_VALUES)[number]
export type ParcelsSort = (typeof PARCEL_SORT_VALUES)[number]

export type ParcelsSearch = {
  q?: string
  filter?: ParcelsFilter
  /** A–Z by name is the bare address. */
  sort?: Exclude<ParcelsSort, 'name'>
  dir?: 'desc'
  page?: number
  /** Add parcel, held in the address so Back closes it. */
  sheet?: 'add'
  /** ⌘K's *Add encumbrance…* away from a parcel: choosing a row opens its Add encumbrance. */
  pick?: 'encumbrance'
  /** The top bar's company (the shell's `?entity`, decision 0014). */
  entity?: string
  /** List is the bare address; `map` shows every parcel with a boundary (slice 3). */
  view?: 'map'
  /** On the map: the selected parcel (Back-friendly, shareable). */
  sel?: string
}

export function validateParcelsSearch(search: Record<string, unknown>): ParcelsSearch {
  const sort = oneOf(search.sort, PARCEL_SORT_VALUES)
  return {
    q: textParam(search.q, 100),
    filter: oneOf(search.filter, PARCEL_FILTER_VALUES),
    sort: sort === 'name' ? undefined : sort,
    dir: search.dir === 'desc' ? 'desc' : undefined,
    page: pageParam(search.page),
    sheet: search.sheet === 'add' ? 'add' : undefined,
    pick: search.pick === 'encumbrance' ? 'encumbrance' : undefined,
    view: search.view === 'map' ? 'map' : undefined,
    sel: search.view === 'map' ? uuidParam(search.sel) : undefined,
  }
}

import type { UnitListFilter, UnitListSort } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Sales → Units' address: `/sales/units?view=list&status=available&unit=<id>`. The project and
 * company are the shell's `?project` and `?entity` (decisions 0014, 0030). Hand-written, not zod:
 * route search validation runs in the entry bundle (bundle-check allows this one file).
 */

/*
 * Spelt out, not imported: a value from shared's Sales catalog here would bring the whole catalog
 * into the entry bundle with it (the lazy chunks' labels too). units-search.test.ts keeps them equal.
 */
export const LIST_FILTERS: readonly UnitListFilter[] = [
  'available',
  'reserved',
  'sold',
  'not_released',
  'blocked',
  'no_price',
  'archived',
]
export const LIST_SORTS: readonly UnitListSort[] = ['number', 'price', 'status', 'updated']

/**
 * Add units, Edit unit (with `unit`), Unit types, the price sheet, ⌘K's Reserve (slice 3) and the
 * sales register's import history (slice 5).
 */
export const UNITS_SHEETS = ['add', 'edit', 'types', 'price-sheet', 'reserve', 'imports'] as const
export type UnitsSheet = (typeof UNITS_SHEETS)[number]

export type UnitsSearch = {
  /** The grid is the bare address. */
  view?: 'list'
  /** A unit type's chip. */
  type?: string
  /** Status chip; `archived` only on the list. */
  status?: UnitListFilter
  /** The list's search. */
  q?: string
  /** The list's sort; by number is the bare address. */
  sort?: Exclude<UnitListSort, 'number'>
  dir?: 'desc'
  page?: number
  /** The unit sheet over the page. */
  unit?: string
  sheet?: UnitsSheet
}

export function validateUnitsSearch(search: Record<string, unknown>): UnitsSearch {
  const list = search.view === 'list'
  const status = oneOf(search.status, LIST_FILTERS)
  const sort = oneOf(search.sort, LIST_SORTS)
  const unit = uuidParam(search.unit)
  const sheet = oneOf(search.sheet, UNITS_SHEETS)
  return {
    view: list ? 'list' : undefined,
    type: uuidParam(search.type),
    // The grid shows live units only: Archived is the list's.
    status: status === 'archived' && !list ? undefined : status,
    q: list ? textParam(search.q, 40) : undefined,
    sort: list && sort !== 'number' ? sort : undefined,
    dir: list && search.dir === 'desc' ? 'desc' : undefined,
    page: pageParam(search.page),
    unit,
    // Edit needs its unit.
    sheet: sheet === 'edit' && !unit ? undefined : sheet,
  }
}

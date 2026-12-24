import type { MaterialGroup } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The Material rates address: `/material-rates?group=steel&q=rebar&material=<id>`. Hand-written,
 * not zod: route search validation runs in the entry bundle (bundle-check allows this one file).
 * Organization-wide, so no company or project filter.
 */

/** Mirrors the shared enum; `satisfies` keeps them in step. */
export const RATES_GROUPS = [
  'cement_concrete',
  'steel',
  'blocks_masonry',
  'aggregates',
  'roofing',
  'finishes',
  'mep',
  'fuel',
  'labour',
  'other',
] as const satisfies readonly MaterialGroup[]

export type RatesSearch = {
  q?: string
  /** All is the bare address. */
  group?: (typeof RATES_GROUPS)[number]
  /** The Archived chip. */
  archived?: true
  page?: number
  /** A material's sheet; with `sheet=quote`, the material Add quote starts on. */
  material?: string
  /** Add quote, over the page or the material's sheet. */
  sheet?: 'quote'
}

export function validateRatesSearch(search: Record<string, unknown>): RatesSearch {
  const archived = search.archived === true || search.archived === 'true'
  return {
    q: textParam(search.q, 80),
    group: archived ? undefined : oneOf(search.group, RATES_GROUPS),
    archived: archived ? true : undefined,
    page: pageParam(search.page),
    material: uuidParam(search.material),
    sheet: search.sheet === 'quote' ? 'quote' : undefined,
  }
}

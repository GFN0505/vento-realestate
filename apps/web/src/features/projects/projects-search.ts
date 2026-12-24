import type { ListProjectsInput } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The projects list address: `/projects?filter=behind&q=gardens&sort=progress&page=2&sheet=new&parcel=…`.
 * Hand-written, not zod: route search validation runs in the entry bundle, so the lists below
 * mirror the shared enums (the `satisfies` checks keep them in step).
 */

type Filter = ListProjectsInput['filter']
type Sort = ListProjectsInput['sort']

/** "All" is the bare address. */
export const PROJECT_FILTER_VALUES = [
  'in_construction',
  'behind',
  'planning',
  'completed',
  'archived',
] as const satisfies readonly Filter[]
export const PROJECT_SORT_VALUES = [
  'updated',
  'name',
  'handover',
  'progress',
] as const satisfies readonly Sort[]

export type ProjectsFilter = (typeof PROJECT_FILTER_VALUES)[number]
export type ProjectsSort = (typeof PROJECT_SORT_VALUES)[number]

export type ProjectsSearch = {
  q?: string
  filter?: ProjectsFilter
  /** Recently updated is the bare address. */
  sort?: Exclude<ProjectsSort, 'updated'>
  /** Each column's natural direction is the bare address; `flip` reverses it. */
  dir?: 'flip'
  page?: number
  /** New project, held in the address so Back closes it. */
  sheet?: 'new'
  /** New project from a parcel's page: that parcel and its location filled in (with `sheet`). */
  parcel?: string
  /** The top bar's company (the shell's `?entity`, decision 0014). */
  entity?: string
}

export function validateProjectsSearch(search: Record<string, unknown>): ProjectsSearch {
  const sort = oneOf(search.sort, PROJECT_SORT_VALUES)
  return {
    q: textParam(search.q, 80),
    filter: oneOf(search.filter, PROJECT_FILTER_VALUES),
    sort: sort === 'updated' ? undefined : sort,
    dir: search.dir === 'flip' ? 'flip' : undefined,
    page: pageParam(search.page),
    sheet: search.sheet === 'new' ? 'new' : undefined,
    parcel: search.sheet === 'new' ? uuidParam(search.parcel) : undefined,
  }
}

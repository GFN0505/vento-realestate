import type { ListProjectsInput } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import type { ProjectsSearch, ProjectsSort } from './projects-search'

/*
 * What an address asks the server for. Out of projects-search.ts so the entry (which validates
 * every route's address) carries only the parser.
 */

export const PROJECTS_PAGE_SIZE = 25

/** Names A–Z and handover soonest first; progress and updated most first. */
const NATURAL: Record<ProjectsSort, 'asc' | 'desc'> = {
  updated: 'desc',
  name: 'asc',
  handover: 'asc',
  progress: 'desc',
}

export function sortDir(search: ProjectsSearch): 'asc' | 'desc' {
  const natural = NATURAL[search.sort ?? 'updated']
  if (search.dir !== 'flip') return natural
  return natural === 'asc' ? 'desc' : 'asc'
}

/** What the list request sends for an address: 25 a page, within the switcher's company. */
export function projectsListInput(search: ProjectsSearch): ListProjectsInput {
  return {
    q: search.q,
    filter: search.filter ?? 'all',
    sort: search.sort ?? 'updated',
    dir: sortDir(search),
    page: search.page ?? 1,
    pageSize: PROJECTS_PAGE_SIZE,
    entityId: uuidParam(search.entity),
  }
}

/** Any filter or search narrowing the list (the filtered-empty state, and Clear filters). */
export function isFiltered(search: ProjectsSearch): boolean {
  return Boolean(search.q || search.filter)
}

/** Clicking a sortable column: a new column starts in its natural order, the same one flips. */
export function nextSort(
  search: ProjectsSearch,
  column: ProjectsSort,
): Pick<ProjectsSearch, 'sort' | 'dir' | 'page'> {
  const current = search.sort ?? 'updated'
  const dir = current === column && search.dir !== 'flip' ? 'flip' : undefined
  return { sort: column === 'updated' ? undefined : column, dir, page: undefined }
}

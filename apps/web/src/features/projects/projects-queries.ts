import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type { ProjectDetail } from '@vento/shared'
import { orpc } from '@/lib/orpc'
import { projectsListInput } from './projects-list-input'
import type { ProjectsSearch } from './projects-search'

/*
 * Projects' queries, shared by the list, the project page, the sheets, ⌘K, the project filter
 * and Home. No zod and no copy here: the routes' loaders import it.
 */

/** A repeat visit shows cached rows at once, then refreshes. */
const STALE_MS = 30_000

export function projectsListQuery(search: ProjectsSearch) {
  return orpc.projects.list.queryOptions({
    input: projectsListInput(search),
    staleTime: STALE_MS,
    // One quiet retry, then "Projects couldn't load" with Try again.
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

export function projectQuery(id: string) {
  return orpc.projects.get.queryOptions({ input: { id }, staleTime: STALE_MS, retry: 1 })
}

/** The project filter and ⌘K: non-archived projects in view, by name. */
export function projectOptionsQuery(entityId: string | undefined, q?: string) {
  return orpc.projects.options.queryOptions({
    input: { pageSize: q ? 5 : 100, entityId, q },
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  })
}

export function projectNameTakenQuery(name: string, excludeId?: string) {
  return orpc.projects.nameTaken.queryOptions({
    input: { name, excludeId },
    staleTime: STALE_MS,
  })
}

export const ACTIVITY_PAGE_SIZE = 25

export function projectActivityQuery(id: string, page = 1) {
  return orpc.projects.activity.queryOptions({
    input: { id, page, pageSize: ACTIVITY_PAGE_SIZE },
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  })
}

export type HomeView = 'pm' | 'executive'

/** Home's parts within the company and project filters (plan §7). */
export function projectsHomeQuery(
  view: HomeView,
  entityId: string | undefined,
  projectId: string | undefined,
) {
  return orpc.projects.home.queryOptions({
    input: { view, entityId, projectId },
    staleTime: STALE_MS,
  })
}

export function parcelCandidatesQuery(projectId: string | undefined, q: string) {
  return orpc.projects.parcels.candidates.queryOptions({
    input: { projectId, q: q || undefined, page: 1, pageSize: 20 },
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  })
}

/**
 * Pass `projectId` when editing: members limited to projects are offered only for their own
 * (decision 0030).
 */
export function managerOptionsQuery(entityId: string, projectId?: string) {
  return orpc.projects.managerOptions.queryOptions({
    input: { entityId, projectId, pageSize: 100 },
    staleTime: STALE_MS,
  })
}

/** Everything that lists or counts projects: the list, ⌘K, the filter, the hint and Home. */
export function invalidateProjectLists(queryClient: QueryClient): void {
  for (const key of [
    orpc.projects.list.key(),
    orpc.projects.options.key(),
    orpc.projects.nameTaken.key(),
    orpc.projects.home.key(),
    orpc.projects.parcels.candidates.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey: key })
  }
}

/** After a write that answers with the project: show it at once, refresh the rest. */
export function refreshProject(queryClient: QueryClient, project: ProjectDetail): void {
  queryClient.setQueryData(projectQuery(project.id).queryKey, project)
  invalidateProjectLists(queryClient)
  void queryClient.invalidateQueries({
    queryKey: orpc.projects.activity.key({ input: { id: project.id } }),
  })
  // A link or unlink changes the parcel's "In development" line.
  void queryClient.invalidateQueries({ queryKey: orpc.land.parcels.get.key() })
}

/** After a write that doesn't answer with the project (archive, restore). */
export function invalidateProject(queryClient: QueryClient, id: string): void {
  void queryClient.invalidateQueries({ queryKey: projectQuery(id).queryKey })
  void queryClient.invalidateQueries({ queryKey: orpc.projects.activity.key({ input: { id } }) })
  invalidateProjectLists(queryClient)
}

let visited = false

/** True once per page load: the first visit waits for its rows, later ones keep the old rows. */
export function firstProjectsVisit(): boolean {
  if (visited) return false
  visited = true
  return true
}

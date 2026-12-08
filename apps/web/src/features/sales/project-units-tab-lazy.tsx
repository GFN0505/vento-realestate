import type { ProjectDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'
import type { ProjectSearch } from '@/features/projects/detail/project-search'
import type { ProjectAddress } from '@/features/projects/detail/use-project-address'
import { GridSkeleton } from './units/units-states'

/*
 * The project's Units tab (Sales slice 1) comes in its own chunk, sharing the grid module with
 * Sales → Units: the project page loads it only when the tab is opened or hovered.
 */

export type ProjectUnitsTabProps = {
  project: ProjectDetail
  search: ProjectSearch
  address: ProjectAddress
}

let promise: Promise<typeof import('./project-units-tab')> | null = null
function load() {
  promise ??= import('./project-units-tab').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

/** On hover or focus of the Units tab. */
export function preloadUnitsTab(): void {
  load().catch(() => {})
}

const Tab = lazy(() => load().then((m) => ({ default: m.ProjectUnitsTab })))

export function LazyProjectUnitsTab(props: ProjectUnitsTabProps) {
  return (
    <Suspense fallback={<GridSkeleton />}>
      <Tab {...props} />
    </Suspense>
  )
}

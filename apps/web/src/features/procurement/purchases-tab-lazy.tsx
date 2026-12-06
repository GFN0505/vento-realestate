import type { ProjectDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import type { ProjectSearch } from '@/features/projects/detail/project-search'
import type { ProjectAddress } from '@/features/projects/detail/use-project-address'

/*
 * The Purchases tab (slice 4) and its request sheets come in their own chunk: the project page
 * loads it only when the tab is opened or hovered, so the plan stays as light as it was.
 */

export type PurchasesTabProps = {
  project: ProjectDetail
  search: ProjectSearch
  address: ProjectAddress
  /** projects.create and the project writable: Request materials, New purchase order. */
  canRequest: boolean
}

let promise: Promise<typeof import('./purchases-tab')> | null = null

function load() {
  promise ??= import('./purchases-tab').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

/** On hover or focus of the Purchases tab, and of ⋯ Request materials. */
export function preloadPurchasesTab(): void {
  load().catch(() => {})
}

const Tab = lazy(() => load().then((m) => ({ default: m.PurchasesTab })))

export function LazyPurchasesTab(props: PurchasesTabProps) {
  return (
    <Suspense fallback={<PurchasesSkeleton />}>
      <Tab {...props} />
    </Suspense>
  )
}

const ROWS = ['a', 'b', 'c', 'd'] as const

/** Rows in the tab's final layout: two cards of two-line rows. */
export function PurchasesSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      {[3, 4].map((rows) => (
        <div key={rows} className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:p-5">
          <Skeleton className="h-4 w-32" />
          {ROWS.slice(0, rows).map((row) => (
            <div key={row} className="flex items-center justify-between gap-3">
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-56 max-w-full" />
                <Skeleton className="h-3 w-40 max-w-full" />
              </div>
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

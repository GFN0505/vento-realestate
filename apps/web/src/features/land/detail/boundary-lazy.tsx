import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { lazy, Suspense } from 'react'
import type { BoundarySheetProps } from '../boundary/boundary-sheet'
import type { BoundaryTabProps } from './boundary-tab'

/*
 * The parcel page's boundary pieces, each in its own chunk: the Boundary tab, the map it shows
 * (`land-map`), and Edit boundary (`boundary`). Downloaded on hover or focus of the tab or an
 * action, or at once when the address already holds them; never with the page. This file is the
 * page's only link to them, so the page (and Home's list of what to preload for it) stays small.
 */

type Loader<T> = { promise: Promise<T> | null; load: () => Promise<T> }

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loader<T>(load: () => Promise<T>): Loader<T> {
  const l: Loader<T> = {
    promise: null,
    load: () => {
      l.promise ??= load().catch((error: unknown) => {
        l.promise = null
        throw error
      })
      return l.promise
    },
  }
  return l
}

const tab = loader(() => import('./boundary-tab'))
const map = loader(() => import('../map/land-map'))
const sheet = loader(() => import('../boundary/boundary'))

const quietly = (l: Loader<unknown>) => {
  l.load().catch(() => {
    // Offline: showing it tries again.
  })
}

/** The tab and its map together, so a visit straight to `?tab=boundary` isn't a waterfall. */
export function preloadBoundaryTab(): void {
  quietly(tab)
  quietly(map)
}

export function preloadBoundarySheet(): void {
  quietly(sheet)
  quietly(map)
}

const Tab = lazy(() => tab.load().then((m) => ({ default: m.BoundaryTab })))
const Sheet = lazy(() => sheet.load().then((m) => ({ default: m.BoundarySheet })))

export function LazyBoundaryTab(props: BoundaryTabProps) {
  return (
    <Suspense fallback={<BoundaryTabPlaceholder />}>
      <Tab {...props} />
    </Suspense>
  )
}

/** Mounts nothing until first opened, then stays mounted so it can slide out. */
export function LazyBoundarySheet(props: BoundarySheetProps) {
  if (!props.open && sheet.promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}

/**
 * The tab's shape while its code downloads: the map's box at its final height (240 px on phones,
 * 320 px from 768 px, as `vento-boundary-map` in map-frame.css), then the lines under it.
 */
function BoundaryTabPlaceholder() {
  const wide = useMediaQuery('(min-width: 768px)')
  return (
    <div aria-hidden className="flex flex-col gap-4 px-4 py-4">
      <Skeleton className="w-full rounded-[10px]" style={{ height: wide ? 320 : 240 }} />
      <Skeleton className="h-3 w-80 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

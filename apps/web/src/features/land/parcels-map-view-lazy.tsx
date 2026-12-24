import { PHONE_QUERY, useHeightToBottomBar, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { lazy, Suspense } from 'react'
import type { ParcelsMapViewProps } from './parcels-map-view'

/*
 * The Map view (and through it Leaflet, in the `land-map` chunk) downloads when someone heads for
 * the List | Map toggle or opens `?view=map`; never with the list (plan §7: the list route grows
 * by the toggle and this call only).
 */

/** Phones: the map fills the screen down to the sticky bar, never less than this. */
const PHONE_MAP_MIN = 200

let viewPromise: Promise<typeof import('./parcels-map-view')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadView() {
  viewPromise ??= import('./parcels-map-view').catch((error: unknown) => {
    viewPromise = null
    throw error
  })
  return viewPromise
}

export function preloadMapView(): void {
  loadView().catch(() => {
    // Offline: switching to the map tries again.
  })
}

const MapView = lazy(() => loadView().then((m) => ({ default: m.ParcelsMapView })))

export function LazyParcelsMapView(props: ParcelsMapViewProps) {
  return (
    <Suspense fallback={<MapViewPlaceholder />}>
      <MapView {...props} />
    </Suspense>
  )
}

/**
 * The map's box at its final size while its code downloads (no layout shift; `vento-parcels-map`
 * in map-frame.css has the same sizes). Inline, so the list carries no stylesheet for the map.
 */
function MapViewPlaceholder() {
  const phone = useMediaQuery(PHONE_QUERY)
  const fill = useHeightToBottomBar(phone, PHONE_MAP_MIN)
  return (
    <Skeleton
      ref={fill.ref}
      className="rounded-[10px] max-md:rounded-none"
      style={
        phone ? { height: fill.height ?? PHONE_MAP_MIN, marginInline: -16 } : { minHeight: 520 }
      }
    />
  )
}

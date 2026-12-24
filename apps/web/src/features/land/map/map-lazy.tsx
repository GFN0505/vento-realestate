import './map-frame.css'
import { cn } from '@vento/ui/lib/utils'
import { lazy, Suspense } from 'react'
import type { BoundaryMapProps, LandMapProps } from './land-map'

/*
 * Leaflet and the maps live in one chunk (`land-map`, decision 0029), downloaded on hover or
 * focus of the Map toggle or the Boundary tab, or when a map first shows; never with a page and
 * never on Home (bundle-check forbids it). Until it's here, the frame shows at its final size.
 */

let mapPromise: Promise<typeof import('./land-map')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadMap() {
  mapPromise ??= import('./land-map').catch((error: unknown) => {
    mapPromise = null
    throw error
  })
  return mapPromise
}

export function preloadLandMap(): void {
  loadMap().catch(() => {
    // Offline: showing the map tries again.
  })
}

const Parcels = lazy(() => loadMap().then((m) => ({ default: m.LandMap })))
const Boundary = lazy(() => loadMap().then((m) => ({ default: m.BoundaryMap })))

/** The frame at its final size while the chunk downloads: no layout shift when it lands. */
function MapPlaceholder({ className, tall }: { className: string; tall?: boolean }) {
  return (
    <div
      aria-hidden
      data-tall={tall || undefined}
      className={cn('vento-map-frame vento-map-loading', className)}
    />
  )
}

export function LazyLandMap(props: LandMapProps) {
  return (
    <Suspense fallback={<MapPlaceholder className="vento-parcels-map" />}>
      <Parcels {...props} />
    </Suspense>
  )
}

export function LazyBoundaryMap(props: BoundaryMapProps) {
  return (
    <Suspense fallback={<MapPlaceholder className="vento-boundary-map" tall={props.tall} />}>
      <Boundary {...props} />
    </Suspense>
  )
}

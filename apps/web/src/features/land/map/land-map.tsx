import 'leaflet/dist/leaflet.css'
import './land-map.css'
import './map-frame.css'
import type { Bbox, MapTiles, ParcelMapFeature } from '@vento/shared'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { type LatLngBoundsExpression, latLngBounds, layerGroup } from 'leaflet'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { coloursFor } from './map-colours'
import { MapFrame } from './map-fallback'
import { MapKey } from './map-key'
import { boundsOf, featureLayer, largestCluster, overlayPadding, pointsOf } from './map-layers'
import { elsewhereLine, MAP_COPY } from './map-words'
import { reducedMotion, useLeafletMap } from './use-leaflet-map'

// The map chunk's one entry (plan §7: `land-map` ≤ 60 KB gzipped, Leaflet and its CSS included):
// the parcels list's map here, the single-boundary preview beside it.
export { BoundaryMap, type BoundaryMapProps } from './boundary-map'

/** Zoomed out further than this, a parcel draws as a dot at its centroid (plan §8). */
const DOTS_BELOW_ZOOM = 13
/** The viewport is asked for once the map has been still this long (plan §4). */
const VIEWPORT_SETTLE_MS = 300

export type LandMapProps = {
  features: readonly ParcelMapFeature[]
  /** Every boundary the filter matches: the map fits it, and again when the filter changes. */
  extent: Bbox | null
  selectedId: string | undefined
  onSelect: (id: string) => void
  /** The visible area, once still, for the next page of features. */
  onViewport: (bbox: Bbox) => void
  tiles: MapTiles | null
  label: string
  /** Phones: the height down to the sticky bar. */
  height?: number
  /** The selected parcel's card on phones, over the map. */
  children?: ReactNode
}

const toBounds = ([w, s, e, n]: Bbox): LatLngBoundsExpression => [
  [s, w],
  [n, e],
]

/**
 * Every parcel with a boundary (the parcels list's Map view, board LandTitle): coloured by where
 * its title stands, with a legend (a Key on phones) so colour is never alone; a click selects it.
 * The first view fits the biggest group of parcels and names the ones elsewhere. Zoomed out,
 * parcels are dots. Drags freely; Leaflet's keyboard pan and zoom work on the focused map.
 */
export function LandMap({
  features,
  extent,
  selectedId,
  onSelect,
  onViewport,
  tiles,
  label,
  height,
  children,
}: LandMapProps) {
  const { containerRef, map, dark, streetMap } = useLeafletMap({ tiles, preview: false })
  const phone = useMediaQuery(PHONE_QUERY)
  const [dots, setDots] = useState(false)
  const [elsewhere, setElsewhere] = useState<readonly ParcelMapFeature[]>([])
  const latest = useRef({ onSelect, onViewport, features })
  latest.current = { onSelect, onViewport, features }

  // The first view, and again when the filter (so the extent) changes: the biggest group of
  // parcels, with a chip for the rest (UI review U6), clear of the overlays.
  const extentKey = extent ? extent.join(',') : null
  useEffect(() => {
    if (!map || !extentKey) return
    const { inside, outside } = largestCluster(latest.current.features)
    const box = extentKey.split(',').map(Number) as Bbox
    const target = outside.length > 0 && inside.length > 0 ? boundsOf(inside) : toBounds(box)
    setElsewhere(inside.length > 0 ? outside : [])
    map.fitBounds(target, { ...overlayPadding(map), maxZoom: 17, animate: false })
  }, [map, extentKey])

  const showAll = () => {
    if (!map || !extent) return
    setElsewhere([])
    map.fitBounds(toBounds(extent), {
      ...overlayPadding(map),
      maxZoom: 17,
      animate: !reducedMotion(),
    })
  }

  useEffect(() => {
    if (!map) return
    let timer = 0
    const zoomed = () => setDots(map.getZoom() < DOTS_BELOW_ZOOM)
    const moved = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const b = map.getBounds()
        latest.current.onViewport([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
      }, VIEWPORT_SETTLE_MS)
    }
    zoomed()
    map.on('zoomend', zoomed)
    map.on('moveend', moved)
    return () => {
      window.clearTimeout(timer)
      map.off('zoomend', zoomed)
      map.off('moveend', moved)
    }
  }, [map])

  useEffect(() => {
    if (!map) return
    const colours = coloursFor(dark)
    // The selected one last, so it draws on top.
    const ordered = [...features].sort(
      (a, b) => Number(a.id === selectedId) - Number(b.id === selectedId),
    )
    const group = layerGroup(
      ordered.map((f) =>
        featureLayer(f, colours, f.id === selectedId, dots, () => latest.current.onSelect(f.id)),
      ),
    ).addTo(map)
    return () => {
      group.remove()
    }
  }, [map, features, selectedId, dots, dark])

  // Selected (a click or the picker): bring it into view, close enough to see its shape.
  useEffect(() => {
    if (!map || !selectedId) return
    const f = features.find((x) => x.id === selectedId)
    if (!f) return
    const bounds = latLngBounds(pointsOf(f))
    if (!map.getBounds().contains(bounds) || map.getZoom() < DOTS_BELOW_ZOOM) {
      map.fitBounds(bounds, { ...overlayPadding(map), maxZoom: 16, animate: !reducedMotion() })
    }
  }, [map, selectedId, features])

  const chip = elsewhere.length > 0 && (
    <p className="vento-map-chip">
      <span>{elsewhereLine(elsewhere)}</span>
      <button type="button" onClick={showAll}>
        {MAP_COPY.showAll}
      </button>
    </p>
  )
  return (
    <MapFrame
      containerRef={containerRef}
      label={label}
      streetMap={streetMap}
      className="vento-parcels-map"
      height={height}
      top={
        <>
          {phone && <MapKey />}
          {chip}
        </>
      }
    >
      {!phone && <MapKey open />}
      {children}
    </MapFrame>
  )
}

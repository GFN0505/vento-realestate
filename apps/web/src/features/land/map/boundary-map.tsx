import type { MapTiles } from '@vento/shared'
import {
  circleMarker,
  type Direction,
  type LatLngTuple,
  latLngBounds,
  layerGroup,
  polygon,
  tooltip,
} from 'leaflet'
import { useEffect } from 'react'
import { coloursFor } from './map-colours'
import { MapFrame } from './map-fallback'
import { textNode } from './map-layers'
import { MAP_COPY } from './map-words'
import { useLeafletMap } from './use-leaflet-map'

/** Beacon labels show from here in (plan §8): further out they'd cover the boundary. */
const LABELS_FROM_ZOOM = 17

type Ring = readonly (readonly [number, number])[]

export type BoundaryMapProps = {
  /** WGS 84 [lng, lat] from the server (the browser can't reproject); null: nothing to draw yet. */
  ring: Ring | null
  /** Each beacon's name, in ring order ("SC/LA 4412", "Beacon 3"). */
  labels: readonly string[]
  tiles: MapTiles | null
  /** The region's name ("Map of Plot 22, Folu Ayo's boundary"). */
  label: string
  /** Offline: the last drawn boundary stays, with the preview's own line. */
  offline?: boolean
  /** The sheet's preview fills its column from 1024 px. */
  tall?: boolean
  /** Parcels this boundary overlaps, faint, when their outlines are already at hand (U12). */
  others?: readonly Ring[]
}

/** Which side of the boundary a beacon is on, so its label goes outward, not over the land. */
function outward(point: LatLngTuple, centre: LatLngTuple): Direction {
  const dLat = point[0] - centre[0]
  const dLng = point[1] - centre[1]
  if (Math.abs(dLat) > Math.abs(dLng)) return dLat > 0 ? 'top' : 'bottom'
  return dLng > 0 ? 'right' : 'left'
}

const OFFSET: Record<string, [number, number]> = {
  top: [0, -6],
  bottom: [0, 6],
  left: [-6, 0],
  right: [6, 0],
}

const toPoints = (ring: Ring): LatLngTuple[] => ring.map(([lng, lat]) => [lat, lng])

/**
 * One parcel's boundary (the Boundary tab and the Edit boundary preview): the polygon fitted to
 * the view with room for its labels, a dot on each beacon and, close in, its label outside the
 * land. Previews don't drag on touch screens.
 */
export function BoundaryMap({
  ring,
  labels,
  tiles,
  label,
  offline,
  tall,
  others,
}: BoundaryMapProps) {
  const { containerRef, map, dark, streetMap } = useLeafletMap({ tiles, preview: true })
  // By content: a new array with the same beacons must not refit (and undo someone's zoom).
  const ringKey = ring && ring.length >= 3 ? JSON.stringify(ring) : null
  const labelsKey = JSON.stringify(labels)
  const othersKey = JSON.stringify(others ?? [])

  useEffect(() => {
    if (!map || !ringKey) return
    const colours = coloursFor(dark)
    const names: string[] = JSON.parse(labelsKey)
    const points = toPoints(JSON.parse(ringKey) as [number, number][])
    const centre = latLngBounds(points).getCenter()
    const neighbours = (JSON.parse(othersKey) as [number, number][][]).map((r) =>
      polygon(toPoints(r), {
        color: colours.slate,
        weight: 1.5,
        dashArray: '4 4',
        fillColor: colours.slate,
        fillOpacity: 0.06,
        interactive: false,
      }),
    )
    const shape = polygon(points, {
      color: colours.line,
      weight: 2,
      dashArray: '6 4',
      fillColor: colours.fill,
      fillOpacity: 0.18,
      interactive: false,
    })
    const dots = points.map((point) =>
      circleMarker(point, {
        radius: 5,
        color: colours.line,
        weight: 2,
        fillColor: colours.dot,
        fillOpacity: 1,
        interactive: false,
      }),
    )
    const tips = points.map((point, i) => {
      const direction = outward(point, [centre.lat, centre.lng])
      return tooltip({
        permanent: true,
        direction,
        offset: OFFSET[direction],
        className: 'vento-map-label',
      })
        .setLatLng(point)
        .setContent(textNode(names[i] ?? `Beacon ${i + 1}`))
    })
    const drawn = layerGroup([...neighbours, shape, ...dots]).addTo(map)
    const named = layerGroup(tips)
    const showNames = () => {
      if (map.getZoom() >= LABELS_FROM_ZOOM) named.addTo(map)
      else named.remove()
    }
    map.on('zoomend', showNames)
    // Room for the labels either side, and for the quiet line and attribution below.
    map.fitBounds(latLngBounds(points), {
      paddingTopLeft: [72, 32],
      paddingBottomRight: [72, 44],
      maxZoom: 18,
      animate: false,
    })
    showNames()
    return () => {
      map.off('zoomend', showNames)
      drawn.remove()
      named.remove()
    }
  }, [map, ringKey, labelsKey, othersKey, dark])

  return (
    <MapFrame
      containerRef={containerRef}
      label={label}
      streetMap={streetMap}
      offline={offline}
      noticeAt="bottom"
      className="vento-boundary-map"
      tall={tall}
    >
      {!ringKey && <p className="vento-map-empty">{MAP_COPY.emptyPreview}</p>}
    </MapFrame>
  )
}

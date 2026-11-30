import type { ParcelMapFeature } from '@vento/shared'
import {
  circleMarker,
  type LatLngBounds,
  type LatLngTuple,
  type Layer,
  type Map as LeafletMap,
  latLngBounds,
  layerGroup,
  type Path,
  type PointExpression,
  polygon,
} from 'leaflet'
import { featureTone, type MapColours } from './map-colours'

/*
 * How the parcels list's map draws a parcel, where the map's own overlays sit (so a fit never
 * hides a parcel under them), and which parcels belong together on the first view.
 */

export const pointsOf = (f: Pick<ParcelMapFeature, 'ring'>): LatLngTuple[] =>
  f.ring.map(([lng, lat]) => [lat, lng])

/** People type parcel names and beacon labels: text nodes, never HTML. */
export function textNode(text: string): HTMLElement {
  const span = document.createElement('span')
  span.textContent = text
  return span
}

/**
 * Polygons and dots are for pointers only: the Parcel picker is the keyboard and screen-reader
 * route (UI review U4), so a shape never takes focus.
 */
function pointerOnly<T extends Path>(shape: T): T {
  shape.on('add', () => shape.getElement()?.setAttribute('tabindex', '-1'))
  return shape
}

/** Half of a 44 px touch target: the invisible circle round a dot (U6). */
const HIT_RADIUS = 22

/**
 * One parcel: its polygon, or zoomed out a dot inside an invisible 44 px target. Blocking sales
 * is dashed as well as rose, so colour is never the only sign (U7).
 */
export function featureLayer(
  f: ParcelMapFeature,
  colours: MapColours,
  selected: boolean,
  dots: boolean,
  onClick: () => void,
): Layer {
  const tone = featureTone(f)
  const colour = colours[tone]
  const style = {
    color: colour,
    weight: selected ? 3.5 : 2,
    fillColor: colour,
    fillOpacity: selected ? 0.34 : 0.18,
    dashArray: tone === 'rose' ? (dots ? '3 2' : '7 4') : undefined,
    bubblingMouseEvents: false,
  }
  const tip = { direction: 'top' as const, sticky: !dots }
  if (!dots) {
    return pointerOnly(polygon(pointsOf(f), style))
      .bindTooltip(textNode(f.name), tip)
      .on('click', onClick)
  }
  const [lng, lat] = f.centroid
  const dot = circleMarker([lat, lng], {
    ...style,
    radius: selected ? 9 : 7,
    fillOpacity: 0.9,
    interactive: false,
  })
  const hit = pointerOnly(
    circleMarker([lat, lng], { radius: HIT_RADIUS, stroke: false, fillOpacity: 0, fill: true }),
  )
    .bindTooltip(textNode(f.name), tip)
    .on('click', onClick)
  return layerGroup([dot, hit])
}

/** The overlays a fit must keep parcels clear of: the legend, notices and chip above, the card below. */
export function overlayPadding(map: LeafletMap): {
  paddingTopLeft: PointExpression
  paddingBottomRight: PointExpression
} {
  const frame = map.getContainer().parentElement
  const height = (selector: string) =>
    frame?.querySelector(selector)?.getBoundingClientRect().height ?? 0
  const top = Math.max(height('.vento-map-top'), 0)
  const bottom = Math.max(height('.vento-map-card'), height('.vento-map-legend.is-bottom'))
  return { paddingTopLeft: [40, 20 + top], paddingBottomRight: [40, 24 + bottom] }
}

/** About 55 km: parcels nearer than this to one another belong to the same place. */
const CLUSTER_DEGREES = 0.5

/**
 * The first view (UI review U6): the biggest group of parcels near one another, and the parcels
 * elsewhere (one Abuja plot shouldn't turn Lagos into dots). Single linkage on centroids;
 * n ≤ 200, so O(n²) is nothing.
 */
export function largestCluster<T extends Pick<ParcelMapFeature, 'centroid'>>(
  features: readonly T[],
): { inside: T[]; outside: T[] } {
  const group = features.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : root(group[i] as number))
  features.forEach((a, i) => {
    features.forEach((b, j) => {
      if (j <= i) return
      const near =
        Math.abs(a.centroid[0] - b.centroid[0]) <= CLUSTER_DEGREES &&
        Math.abs(a.centroid[1] - b.centroid[1]) <= CLUSTER_DEGREES
      if (near) group[root(j)] = root(i)
    })
  })
  const sizes = new Map<number, number>()
  for (let i = 0; i < features.length; i++) sizes.set(root(i), (sizes.get(root(i)) ?? 0) + 1)
  let biggest = -1
  let most = 0
  for (const [r, n] of sizes) {
    if (n > most) {
      biggest = r
      most = n
    }
  }
  return {
    inside: features.filter((_, i) => root(i) === biggest),
    outside: features.filter((_, i) => root(i) !== biggest),
  }
}

export const boundsOf = (features: readonly Pick<ParcelMapFeature, 'ring'>[]): LatLngBounds =>
  latLngBounds(features.flatMap(pointsOf))

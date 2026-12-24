import type { MapTiles } from '@vento/shared'
import { resolveTheme, useTheme } from '@vento/ui/lib/theme'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Control, map as createMap, DomUtil, type Map as LeafletMap, tileLayer } from 'leaflet'
import { useEffect, useRef, useState } from 'react'

/*
 * Plain Leaflet (decision 0029), one map per container, through this hook rather than
 * react-leaflet: one dependency less, and the map's own state stays out of React. Tiles come from
 * server configuration (`land.mapSetup`); without them the boundaries draw on the plain grid.
 */

/** Nigeria, before anything is fitted. */
const NIGERIA: [number, number] = [9.08, 8.68]
const COUNTRY_ZOOM = 6

/** No tiles configured, tiles that didn't load, or a street map under the boundaries. */
export type StreetMap = 'none' | 'failed' | 'shown'

/** Reduced motion: no inertia, no animated zoom, fit or pan (R5). */
export const reducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

type Options = {
  tiles: MapTiles | null
  /**
   * The parcels list's map drags freely. The tab's and sheet's previews don't drag on touch
   * screens (the zoom buttons stay), so a finger on the map still scrolls the page.
   */
  preview: boolean
}

/** The map's attribution as text: it comes from server configuration, so never innerHTML. */
function textAttribution(text: string): Control {
  const control = new Control({ position: 'bottomright' })
  control.onAdd = () => {
    const box = DomUtil.create('div', 'leaflet-control-attribution')
    box.textContent = text
    return box
  }
  return control
}

export function useLeafletMap({ tiles, preview }: Options) {
  const containerRef = useRef<HTMLElement | null>(null)
  const [map, setMap] = useState<LeafletMap | null>(null)
  const [tilesFailed, setTilesFailed] = useState(false)
  // On System, the device's own switch counts too (useTheme stays 'system' when it flips).
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const dark = resolveTheme(useTheme(), systemDark) === 'dark'

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const touch = window.matchMedia?.('(pointer: coarse)').matches === true
    const still = reducedMotion()
    const created = createMap(container, {
      attributionControl: false,
      keyboard: true,
      dragging: !(preview && touch),
      // Previews sit in a scrolling page or sheet: the wheel scrolls it, the buttons zoom.
      scrollWheelZoom: !preview,
      zoomSnap: 0.5,
      inertia: !still,
      zoomAnimation: !still,
      fadeAnimation: !still,
      markerZoomAnimation: !still,
      minZoom: 5,
      // Without tiles nothing caps the zoom; a boundary still reads at plot scale.
      maxZoom: 19,
    }).setView(NIGERIA, COUNTRY_ZOOM)
    // The drawing is for pointers and eyes; the Parcel picker and the beacon tables carry the
    // same facts for keyboards and screen readers (UI review U4).
    for (const pane of ['tilePane', 'overlayPane', 'markerPane', 'tooltipPane', 'popupPane']) {
      created.getPane(pane)?.setAttribute('aria-hidden', 'true')
    }
    setMap(created)
    // A sheet slides in and a phone rotates: Leaflet measures its box again.
    const resized = new ResizeObserver(() => created.invalidateSize({ pan: false }))
    resized.observe(container)
    return () => {
      resized.disconnect()
      created.remove()
      setMap(null)
    }
    // Made once per container; tiles and the theme change below without remaking it.
  }, [preview])

  useEffect(() => {
    if (!map || !tiles) return
    const layer = tileLayer(dark ? tiles.dark : tiles.light, {
      maxZoom: tiles.maxZoom,
      // The provider sees our origin, never the /land/<id> path (decision 0029).
      referrerPolicy: 'strict-origin',
    })
    // Leaflet fires `load` once every tile in view has settled, failed ones included, so the
    // tiles are counted per round of loading: none arrived and some failed means no street map.
    let loaded = 0
    let failed = 0
    layer.on('loading', () => {
      loaded = 0
      failed = 0
    })
    layer.on('tileload', () => {
      loaded += 1
    })
    layer.on('tileerror', () => {
      failed += 1
    })
    layer.on('load', () => setTilesFailed(loaded === 0 && failed > 0))
    layer.addTo(map)
    const attribution = textAttribution(tiles.attribution).addTo(map)
    return () => {
      layer.remove()
      attribution.remove()
    }
  }, [map, tiles, dark])

  const streetMap: StreetMap = tiles === null ? 'none' : tilesFailed ? 'failed' : 'shown'
  return { containerRef, map, dark, streetMap, still: reducedMotion() }
}

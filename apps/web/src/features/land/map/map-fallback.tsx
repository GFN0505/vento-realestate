import { cn } from '@vento/ui/lib/utils'
import type { ReactNode, RefObject } from 'react'
import { MAP_COPY } from './map-words'
import type { StreetMap } from './use-leaflet-map'

type Props = {
  containerRef: RefObject<HTMLElement | null>
  /** The region's name for screen readers ("Map of 4 parcels"). */
  label: string
  /** Without a street map (none configured, or it failed) a quiet line says so. */
  streetMap: StreetMap
  /** The preview's own line while offline (it replaces the street map line). */
  offline?: boolean
  /**
   * Where the quiet line sits: beside the zoom buttons on the list's map, bottom-left on a single
   * boundary so it never covers the polygon or its labels (UI review U10).
   */
  noticeAt?: 'top' | 'bottom'
  /** More of the top row: the key on phones, the "elsewhere" chip. */
  top?: ReactNode
  /** The sheet's preview fills its column from 1024 px. */
  tall?: boolean
  className?: string
  /** Phones: the list's map fills the screen down to the sticky bar (measured by the page). */
  height?: number
  /** Overlays: the legend, the selected parcel card on phones, the empty preview's line. */
  children?: ReactNode
}

/**
 * A map's frame: Leaflet's container (a labelled region; Leaflet's keyboard pan and zoom stay
 * on), and the quiet line when there's no street map. The boundaries draw on the board's plain
 * grid either way (decision 0029: maps fail soft).
 */
export function MapFrame({
  containerRef,
  label,
  streetMap,
  offline = false,
  noticeAt = 'top',
  top,
  tall,
  className,
  height,
  children,
}: Props) {
  const notice = offline
    ? MAP_COPY.previewOffline
    : streetMap === 'none'
      ? MAP_COPY.noStreetMap
      : streetMap === 'failed'
        ? MAP_COPY.streetMapFailed
        : null
  const line = notice && (
    <p role="status" className={cn('vento-map-notice', noticeAt === 'bottom' && 'is-bottom')}>
      {notice}
    </p>
  )
  return (
    <div
      className={cn('vento-map-frame', className)}
      data-tall={tall || undefined}
      style={height ? { height } : undefined}
    >
      {/* A labelled section is a region: Leaflet's keyboard pan and zoom work once it's focused. */}
      <section ref={containerRef} aria-label={label} className="vento-map" />
      {(top || (line && noticeAt === 'top')) && (
        <div className="vento-map-top">
          {noticeAt === 'top' && line}
          {top}
        </div>
      )}
      {noticeAt === 'bottom' && line}
      {children}
    </div>
  )
}

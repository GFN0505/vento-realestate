import { useQuery } from '@tanstack/react-query'
import type { Bbox } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PHONE_QUERY, useHeightToBottomBar, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { MapPinnedIcon } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { LAND_COPY } from './land-words'
import { LandMap } from './map/land-map'
import { capLine, MAP_COPY, parcelsMapLabel, withoutBoundaryLine } from './map/map-words'
import { useMapSetup } from './map/use-map-setup'
import { isFiltered } from './parcels-list'
import { parcelsMapQuery } from './parcels-queries'
import type { ParcelsSearch } from './parcels-search'
import { SelectedParcel } from './selected-parcel'

export type ParcelsMapViewProps = {
  search: ParcelsSearch
  update: (patch: Partial<ParcelsSearch>, options?: { replace?: boolean }) => void
}

/**
 * The parcels list's Map view (boards LandTitle, LandTitleMobile; `?view=map`): every parcel with
 * a boundary that the search, chip and company match, beside the selected parcel's facts (a
 * bottom card on phones). The first request fits the map; when it didn't bring every parcel,
 * panning asks for what's in view (at most 200, plan §4).
 */
/** Phones: the map is never shorter than this, even on a 667 px screen. */
const PHONE_MAP_MIN = 200
/** Tall enough for the selected parcel's card over the map and the parcel still in view. */
const ROOMY_PHONE_MAP = 420

/** The card under a short phone's map; picking a parcel brings it above the sticky bar. */
function BelowMap({ selectedId, children }: { selectedId?: string; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!selectedId) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    card.current?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' })
  }, [selectedId])
  return (
    // Clear of the sticky bar and tab bar when scrolled to.
    <div
      ref={card}
      className="vento-map-below"
      style={{ scrollMarginBottom: 128, marginBottom: 72 }}
    >
      {children}
    </div>
  )
}

export function ParcelsMapView({ search, update }: ParcelsMapViewProps) {
  const phone = useMediaQuery(PHONE_QUERY)
  const fill = useHeightToBottomBar(phone, PHONE_MAP_MIN)
  const frameHeight = phone ? { height: fill.height ?? PHONE_MAP_MIN } : undefined
  const setup = useMapSetup()
  const whole = useQuery(parcelsMapQuery(search))
  const [bbox, setBbox] = useState<Bbox | null>(null)
  const everything = whole.data !== undefined && whole.data.total <= whole.data.items.length
  const viewport = useQuery({
    ...parcelsMapQuery(search, bbox ?? undefined),
    enabled: bbox !== null && whole.data !== undefined && !everything,
  })
  const data = !everything && viewport.data ? viewport.data : whole.data

  if (whole.isError && !whole.data) {
    // The map's own box, so nothing jumps when it loads on Try again (U13).
    return (
      <div
        ref={fill.ref}
        style={frameHeight}
        className="vento-map-frame vento-parcels-map flex flex-col items-center justify-center gap-3 px-5 text-center"
      >
        <p role="alert" className="text-[13px] text-muted-foreground">
          {MAP_COPY.loadError}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void whole.refetch()}
          disabled={whole.isFetching}
          className="max-md:h-11"
        >
          {MAP_COPY.tryAgain}
        </Button>
      </div>
    )
  }
  if (!whole.data || !data) {
    return (
      <div
        ref={fill.ref}
        aria-hidden
        className="vento-map-frame vento-parcels-map vento-map-loading"
        style={frameHeight}
      />
    )
  }
  if (whole.data.total === 0) {
    const filtered = isFiltered(search)
    return (
      <EmptyState
        icon={MapPinnedIcon}
        action={
          filtered && (
            <Button
              variant="outline"
              onClick={() => update({ q: undefined, filter: undefined })}
              className="max-md:h-11"
            >
              {LAND_COPY.clearFilters}
            </Button>
          )
        }
      >
        {filtered ? MAP_COPY.filteredEmpty : MAP_COPY.empty}
      </EmptyState>
    )
  }

  const features = data.items
  const selected = features.find((f) => f.id === search.sel) ?? null
  const select = (id: string, replace: boolean) => update({ sel: id }, { replace })
  // A phone with room shows the card over the map; a short one (375 × 667) can't spare the
  // map's height, so the card follows it and comes into view when a parcel is picked (U1).
  const overlay = phone && (fill.height ?? 0) >= ROOMY_PHONE_MAP
  const panel = (
    <SelectedParcel
      features={features}
      selected={selected}
      search={search}
      onPick={(id) => select(id, true)}
      compact={phone}
    />
  )
  return (
    <div className="flex flex-col gap-3">
      {(whole.data.withoutBoundary > 0 || data.total > features.length) && (
        <div role="status" className="flex flex-col gap-1 text-[13px] text-muted-foreground">
          {whole.data.withoutBoundary > 0 && (
            <p>{withoutBoundaryLine(whole.data.total, whole.data.withoutBoundary)}</p>
          )}
          {data.total > features.length && <p>{capLine(features.length, data.total)}</p>}
        </div>
      )}
      <div ref={fill.ref} className="flex flex-wrap items-start gap-4">
        <LandMap
          height={fill.height ?? undefined}
          features={features}
          extent={whole.data.extent}
          selectedId={selected?.id}
          onSelect={(id) => select(id, false)}
          onViewport={setBbox}
          tiles={setup.data?.tiles ?? null}
          label={parcelsMapLabel(features.length)}
        >
          {overlay && <div className="vento-map-card">{panel}</div>}
        </LandMap>
        {!phone && <aside className="vento-parcels-panel">{panel}</aside>}
      </div>
      {phone && !overlay && <BelowMap selectedId={selected?.id}>{panel}</BelowMap>}
    </div>
  )
}

import { useQuery } from '@tanstack/react-query'
import { beaconName, type ParcelDetail } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { MapPinnedIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { ResultLineView, WarningLines } from '../boundary/boundary-notices'
import {
  accuracyLine,
  BOUNDARY_COPY,
  outsideAreaOfUseLine,
  outsideStateLine,
  resultLine,
  setByLine,
} from '../boundary/boundary-words'
import { LazyBoundaryMap } from '../map/map-lazy'
import { boundaryMapLabel } from '../map/map-words'
import { useMapSetup } from '../map/use-map-setup'
import { boundaryQuery } from '../parcels-queries'
import { BoundaryBeacons } from './boundary-beacons'

export type BoundaryTabProps = {
  parcel: ParcelDetail
  /** Edit (or Add) boundary; null for viewers and read-only parcels. */
  onEdit: (() => void) | null
  /** Hover or focus on Edit: start downloading the sheet. */
  onIntent: () => void
  /** Below 1024 px the action sits under the content (wide screens: in the tab bar). */
  actionBelow: boolean
}

/**
 * The parcel's Boundary tab (`pattern`; ParcelDetail has no map): the map fitted to the polygon,
 * how closely it's placed, the area check, overlaps, the beacons as typed, and who set them.
 */
export function BoundaryTab({ parcel, onEdit, onIntent, actionBelow }: BoundaryTabProps) {
  const query = useQuery(boundaryQuery(parcel.id))
  const setup = useMapSetup()
  const online = useOnline()
  const boundary = query.data

  if (query.isError && boundary === undefined) {
    return (
      <div className="flex flex-col items-start gap-3 px-4 py-5">
        <p className="text-[13px] text-muted-foreground">{BOUNDARY_COPY.loadError}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="max-md:h-11"
        >
          {BOUNDARY_COPY.tryAgain}
        </Button>
      </div>
    )
  }
  if (boundary === undefined) return <BoundaryTabSkeleton />
  if (boundary === null) {
    return (
      <div className="p-4">
        <EmptyState
          icon={MapPinnedIcon}
          className="border-0"
          action={
            onEdit && (
              <Button
                onClick={onEdit}
                onPointerEnter={onIntent}
                onFocus={onIntent}
                // The page's primary action stays Update {stage}: this one is quieter (U8).
                variant="outline"
                className="max-md:h-11"
              >
                <PlusIcon aria-hidden />
                {BOUNDARY_COPY.add}
              </Button>
            )
          }
        >
          {onEdit ? BOUNDARY_COPY.empty : BOUNDARY_COPY.emptyViewer}
        </EmptyState>
      </div>
    )
  }

  const placement = [
    ...(boundary.outsideState ? [outsideStateLine(parcel.state)] : []),
    ...(boundary.outsideAreaOfUse ? [outsideAreaOfUseLine(boundary.coordinateSystem.label)] : []),
  ]
  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <LazyBoundaryMap
        ring={boundary.ring}
        labels={boundary.beacons.map(beaconName)}
        tiles={setup.data?.tiles ?? null}
        label={boundaryMapLabel(parcel.name)}
        offline={!online}
      />
      <p className="text-pretty text-muted-foreground text-xs">
        {accuracyLine(boundary.coordinateSystem)}
      </p>
      <ResultLineView
        line={resultLine(boundary.areaSqm, boundary.beacons.length, boundary.comparison)}
      />
      <WarningLines findings={boundary} placement={placement} />
      <BoundaryBeacons beacons={boundary.beacons} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs">
          {setByLine(boundary.setBy.name, boundary.setAt)}
        </p>
        {actionBelow && onEdit && (
          <Button variant="outline" onClick={onEdit} onFocus={onIntent} className="max-md:h-11">
            <PencilIcon aria-hidden />
            {BOUNDARY_COPY.edit}
          </Button>
        )}
      </div>
    </div>
  )
}

/** The tab's shape while the boundary loads (no layout shift when it arrives). */
function BoundaryTabSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4 px-4 py-4">
      <div className="vento-map-frame vento-boundary-map vento-map-loading" />
      <Skeleton className="h-3 w-80 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

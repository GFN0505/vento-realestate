import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ParcelDetail } from '@vento/shared'
import { MapPinnedIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { SheetFrame } from '@/features/team/sheet-frame'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { SheetIcon } from '../detail/encumbrance/sheet-shell'
import { useMapSetup } from '../map/use-map-setup'
import { ParcelReadOnlyBanner } from '../parcel-read-only'
import { type Guard, SheetFooter } from '../parcel-sheet/sheet-parts'
import { boundaryQuery } from '../parcels-queries'
import { BoundaryEditor } from './boundary-editor'
import { QuietLine } from './boundary-notices'
import { BOUNDARY_COPY } from './boundary-words'

export type BoundarySheetProps = {
  open: boolean
  parcel: ParcelDetail
  /** Land & title edit, and the parcel and its company not archived. */
  allowed: boolean
  onClose: () => void
}

/**
 * Edit boundary / Add boundary (`?sheet=boundary`; ParcelEditor board as a wide side sheet,
 * ParcelEditorMobile full screen): the map preview beside the beacons from 1024 px, under them
 * on phones. Back closes it; closing with changes asks first; a refusal keeps every beacon.
 */
export function BoundarySheet({ open, parcel, allowed, onClose }: BoundarySheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const queryClient = useQueryClient()
  const [opening, setOpening] = useState({ open: false, count: 0, at: 0 })
  if (open !== opening.open) {
    setOpening({ open, count: opening.count + (open ? 1 : 0), at: open ? Date.now() : opening.at })
  }
  // The sheet stays mounted between openings, so "fetched after mount" is per opening: every
  // opening asks again, and the editor starts from that answer, never from a cached boundary
  // someone may have changed since (its version is what Save sends).
  const boundary = useQuery({
    ...boundaryQuery(parcel.id),
    enabled: open,
    refetchOnMount: 'always',
  })
  useEffect(() => {
    if (!open) return
    void queryClient.refetchQueries({ queryKey: boundaryQuery(parcel.id).queryKey, exact: true })
  }, [open, parcel.id, queryClient])
  // Offline (or the fetch failed), the cached boundary is still offered: its own version goes
  // with it, so a save against a change made meanwhile is refused as stale, never overwrites it.
  const fresh =
    boundary.data !== undefined &&
    (boundary.dataUpdatedAt >= opening.at || (boundary.isError && !boundary.isFetching))
  const setup = useMapSetup()

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        height={height}
        lead={<SheetIcon icon={MapPinnedIcon} />}
        title={parcel.boundary ? BOUNDARY_COPY.edit : BOUNDARY_COPY.add}
        description={`${parcel.reference} · ${parcel.name}`}
        className="vento-boundary-sheet"
        // The editor puts the cursor on the coordinate system once it's in; never the map (U5).
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.currentTarget as HTMLElement | null)?.focus()
        }}
      >
        {!allowed ? (
          <ReadOnly parcel={parcel} onClose={onClose} />
        ) : boundary.isError && boundary.data === undefined ? (
          <LoadError retrying={boundary.isFetching} onRetry={() => void boundary.refetch()} />
        ) : !fresh || boundary.data === undefined ? (
          <EditorSkeleton />
        ) : (
          <BoundaryEditor
            key={opening.count}
            parcel={parcel}
            boundary={boundary.data}
            setup={setup.data ?? null}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

function ReadOnly({ parcel, onClose }: { parcel: ParcelDetail; onClose: () => void }) {
  return (
    <>
      {parcel.readOnly ? (
        <ParcelReadOnlyBanner parcel={parcel} />
      ) : (
        <p className="text-muted-foreground text-sm">{BOUNDARY_COPY.readOnly}</p>
      )}
      <SheetFooter>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose} className="max-md:h-11 max-md:flex-1">
            Close
          </Button>
        </div>
      </SheetFooter>
    </>
  )
}

function LoadError({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <QuietLine>{BOUNDARY_COPY.loadError}</QuietLine>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={retrying}
        className="max-md:h-11"
      >
        {BOUNDARY_COPY.tryAgain}
      </Button>
    </div>
  )
}

/** The editor's shape while the boundary loads (it's usually cached from the tab). */
function EditorSkeleton() {
  return (
    <div aria-hidden className="vento-boundary-editor">
      <div className="vento-boundary-preview">
        <div className="vento-map-frame vento-boundary-map vento-map-loading" data-tall />
      </div>
      <div className="flex flex-col gap-5">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  )
}

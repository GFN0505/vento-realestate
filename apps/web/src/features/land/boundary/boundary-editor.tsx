import type { MapSetup, ParcelBoundary, ParcelDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useSheetGuard } from '@/lib/use-sheet-guard'
import { DiscardConfirm } from '../detail/encumbrance/sheet-shell'
import { LAND_COPY } from '../land-words'
import { LazyBoundaryMap } from '../map/map-lazy'
import { boundaryMapLabel } from '../map/map-words'
import { type Guard, SheetFooter } from '../parcel-sheet/sheet-parts'
import { focusPlace } from './beacon-grid'
import { BoundaryFields } from './boundary-fields'
import { draftFrom, newDraft, toBoundaryInput } from './boundary-values'
import { BOUNDARY_COPY } from './boundary-words'
import { RemoveBoundaryDialog } from './remove-boundary-dialog'
import { useBoundaryCheck } from './use-boundary-check'
import { useBoundaryDraft } from './use-boundary-draft'
import { useOverlapOutlines, usePreview } from './use-preview'
import { useSaveBoundary } from './use-save-boundary'

const FORM_ID = 'boundary-form'

type Props = {
  parcel: ParcelDetail
  /** null: the parcel has no boundary yet. */
  boundary: ParcelBoundary | null
  setup: MapSetup | null
  guard: Guard
  onClose: () => void
}

export function BoundaryEditor({ parcel, boundary, setup, guard, onClose }: Props) {
  const online = useOnline()
  const root = useRef<HTMLFormElement>(null)
  const [removing, setRemoving] = useState(false)
  const api = useBoundaryDraft(
    () => (boundary ? draftFrom(boundary) : newDraft('')),
    setup?.defaults[parcel.state],
  )
  const check = useBoundaryCheck({ draft: api.draft, parcelId: parcel.id })
  const preview = usePreview(check, api, boundary)
  const others = useOverlapOutlines(check)
  // The cursor starts on the coordinate system, never on the map (UI review U5).
  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>('[data-place="system"]')
      ?.focus({ preventScroll: true })
  }, [])
  const leave = useSheetGuard(api.dirty)
  const save = useSaveBoundary(parcel, boundary, () => {
    guard.current = null
    leave.release()
    onClose()
  })
  guard.current = api.dirty
    ? () => {
        leave.ask()
        return false
      }
    : null

  function submit() {
    const place = api.reveal()
    if (place) return window.requestAnimationFrame(() => focusPlace(root.current, place))
    void save.save(toBoundaryInput(api.draft))
  }

  return (
    <>
      <div className="vento-boundary-editor">
        <div className="vento-boundary-preview">
          <LazyBoundaryMap
            ring={preview?.ring ?? null}
            others={others}
            labels={preview?.labels ?? []}
            tiles={setup?.tiles ?? null}
            label={boundaryMapLabel(parcel.name)}
            offline={!online}
            tall
          />
        </div>
        <form
          id={FORM_ID}
          ref={root}
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <BoundaryFields
            api={api}
            check={check}
            systems={setup?.coordinateSystems ?? null}
            sizeSqm={parcel.sizeSqm}
            stateName={parcel.state}
          />
        </form>
      </div>
      <SheetFooter>
        <SaveErrorAlert error={save.error} />
        {!online && (
          <p role="status" className="text-[13px] text-status-amber-fg">
            {LAND_COPY.offline}
          </p>
        )}
        <div className="flex items-center gap-2">
          {boundary && (
            // One action, so a button rather than a ⋯ menu (and no menu code in this chunk).
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRemoving(true)}
              className="text-destructive hover:text-destructive max-md:size-11"
            >
              <Trash2Icon aria-hidden />
              <span className="max-md:sr-only">{BOUNDARY_COPY.remove}</span>
            </Button>
          )}
          <span className="flex-1" />
          <Button
            variant="ghost"
            onClick={() => (api.dirty ? leave.ask() : onClose())}
            className="max-md:h-11"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM_ID}
            disabled={save.pending || !online}
            aria-busy={save.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {BOUNDARY_COPY.save}
          </Button>
        </div>
      </SheetFooter>
      <RemoveBoundaryDialog
        open={removing}
        parcelName={parcel.name}
        beaconCount={boundary?.beacons.length ?? 0}
        pending={save.pending}
        onOpenChange={setRemoving}
        // Done or refused (the reason shows above the buttons), the question goes away.
        onRemove={() => void save.remove().then(() => setRemoving(false))}
      />
      <DiscardConfirm
        open={leave.asking}
        title="Discard your changes?"
        body="Your changes to this boundary aren't saved yet."
        onKeepEditing={leave.keepEditing}
        onDiscard={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      />
    </>
  )
}

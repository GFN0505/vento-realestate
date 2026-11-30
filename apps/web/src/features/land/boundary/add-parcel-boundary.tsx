import type { BoundaryInput, CreateParcelOutput, NigerianState } from '@vento/shared'
import { type RefObject, useEffect, useImperativeHandle, useRef } from 'react'

type Notices = NonNullable<CreateParcelOutput['notices']>['boundary']

import { useMapSetup } from '../map/use-map-setup'
import { focusPlace } from './beacon-grid'
import { BoundaryFields } from './boundary-fields'
import { hasBeacons, newDraft, toBoundaryInput } from './boundary-values'
import { savedOverlapNote } from './boundary-words'
import { useBoundaryCheck } from './use-boundary-check'
import { useBoundaryDraft } from './use-boundary-draft'

/** What Add parcel asks of its Boundary section when it saves. */
export type AddParcelBoundaryHandle = {
  /**
   * The boundary to send, or none when nothing was typed. Problems show (and, with `focus`, the
   * first gets the cursor) and `ok` is false when what was typed isn't a boundary yet.
   */
  collect: (options: { focus: boolean }) => { ok: true; boundary?: BoundaryInput } | { ok: false }
  /** The toast's second line for what the save found ("It overlaps … by about 0.12 ha."). */
  savedNote: (notices: Notices | undefined) => string | null
}

export type AddParcelBoundaryProps = {
  handle: RefObject<AddParcelBoundaryHandle | null>
  /** The parcel's state as chosen so far ('' until chosen): the system's default, the warning. */
  state: NigerianState | ''
  /** The parcel's Size in m² once it's a size, for the comparison without a survey plan area. */
  sizeSqm: string | null
  /** A beacon table pasted elsewhere in the sheet (it opens this section). */
  pasted: { text: string; n: number } | null
  onDirtyChange: (dirty: boolean) => void
}

/**
 * Add parcel's Boundary section (plan §8): the same fields as Edit boundary, at sheet width,
 * without the map (the parcel's page shows it once saved). The coordinate system starts on the
 * state's default and follows a change of state until it's picked by hand.
 */
export function AddParcelBoundary({
  handle,
  state,
  sizeSqm,
  pasted,
  onDirtyChange,
}: AddParcelBoundaryProps) {
  const root = useRef<HTMLDivElement>(null)
  const setup = useMapSetup()
  const api = useBoundaryDraft(() => newDraft(''), state ? (setup.data?.defaults[state] ?? '') : '')
  const check = useBoundaryCheck({ draft: api.draft, state: state || undefined })
  const started = hasBeacons(api.draft) || api.draft.planArea.value.trim() !== ''

  useImperativeHandle(handle, () => ({
    collect: ({ focus }) => {
      if (!started) return { ok: true }
      const place = api.reveal()
      if (!place) return { ok: true, boundary: toBoundaryInput(api.draft) }
      if (focus) window.requestAnimationFrame(() => focusPlace(root.current, place))
      return { ok: false }
    },
    savedNote: (notices) => (notices ? savedOverlapNote(notices) : null),
  }))

  const { dirty } = api
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])

  return (
    <div ref={root}>
      <BoundaryFields
        api={api}
        check={check}
        systems={setup.data?.coordinateSystems ?? null}
        sizeSqm={sizeSqm}
        stateName={state || null}
        offlineLine
        pasted={pasted}
      />
    </div>
  )
}

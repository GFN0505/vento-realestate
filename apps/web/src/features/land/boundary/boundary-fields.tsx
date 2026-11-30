import type { CoordinateSystemOption } from '@vento/shared'
import { ClipboardPasteIcon } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { BeaconGrid } from './beacon-grid'
import { ResultLineView } from './boundary-notices'
import { closingSide, filledBeacons, localResult, sidesByRow } from './boundary-values'
import { BOUNDARY_COPY, resultLine } from './boundary-words'
import { CheckNotices } from './check-notices'
import { usePasteBeacons } from './paste-beacons-dialog'
import { type BoundaryCheck, misplaced } from './use-boundary-check'
import type { BoundaryDraftApi } from './use-boundary-draft'

type Props = {
  api: BoundaryDraftApi
  check: BoundaryCheck
  /** Offered systems (newest version of each); null while `mapSetup` loads. */
  systems: readonly CoordinateSystemOption[] | null
  /** The parcel's Size in m², for the comparison when no survey plan area is typed. */
  sizeSqm: string | null
  /** The parcel's state, for the outside-the-state warning. */
  stateName: string | null
  /** Add parcel has no map preview, so its offline line shows here. */
  offlineLine?: boolean
  /** A beacon table pasted elsewhere in Add parcel (it opened this section): each used once. */
  pasted?: { text: string; n: number } | null
  disabled?: boolean
}

/**
 * The boundary's fields (ParcelEditor board), shared by Add parcel and Edit boundary: the
 * coordinate system, the beacon grid with Paste from Excel, Area on survey plan, the area check
 * worked out on the device, and what the server's check found.
 */
export function BoundaryFields({
  api,
  check,
  systems,
  sizeSqm,
  stateName,
  offlineLine = false,
  pasted = null,
  disabled,
}: Props) {
  const id = useId()
  const { draft, shown } = api
  const filled = filledBeacons(draft)
  const local = localResult(draft, sizeSqm)
  const system = systems?.find((s) => s.id === draft.coordinateSystemId) ?? null
  const paste = usePasteBeacons({ existingCount: filled.length, onApply: api.paste })
  const lastPaste = useRef(0)
  useEffect(() => {
    if (!pasted || pasted.n === lastPaste.current) return
    lastPaste.current = pasted.n
    paste.pasteText(pasted.text)
  }, [pasted, paste])
  const swap = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={api.swap}
      className="w-fit max-md:h-11"
    >
      {BOUNDARY_COPY.swap}
    </Button>
  )

  return (
    <div className="flex flex-col gap-5">
      <Field data-invalid={!!shown.system}>
        <FieldLabel htmlFor={`${id}-system`}>{BOUNDARY_COPY.system}</FieldLabel>
        <NativeSelect
          id={`${id}-system`}
          name="coordinate-system"
          value={draft.coordinateSystemId}
          disabled={disabled || systems === null}
          onChange={(e) => api.pickSystem(e.target.value)}
          aria-invalid={!!shown.system}
          data-place="system"
        >
          <option value="" disabled>
            {systems === null ? 'Loading…' : BOUNDARY_COPY.systemNone}
          </option>
          {systems?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </NativeSelect>
        {system?.note && <FieldDescription>{system.note}</FieldDescription>}
        <FieldError>{shown.system}</FieldError>
      </Field>

      <fieldset className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-beacons`}>
        <div className="flex items-center justify-between gap-3">
          <span id={`${id}-beacons`} className="font-semibold text-sm">
            {BOUNDARY_COPY.beacons}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={paste.open}
            className="max-md:h-11"
          >
            <ClipboardPasteIcon aria-hidden />
            {BOUNDARY_COPY.paste}
          </Button>
        </div>
        <BeaconGrid
          beacons={draft.beacons}
          problems={shown}
          sides={sidesByRow(draft)}
          closing={closingSide(draft)}
          disabled={disabled}
          onCell={api.setCell}
          onLeave={api.leaveCell}
          onAdd={api.addBeacon}
          onRemove={api.removeBeacon}
          onPasteTable={paste.pasteText}
        />
        {shown.beacons && (
          <p role="alert" className="text-[13px] text-destructive">
            {shown.beacons}
          </p>
        )}
      </fieldset>

      <Field data-invalid={!!shown.planArea}>
        <FieldLabel htmlFor={`${id}-area`}>{BOUNDARY_COPY.planArea}</FieldLabel>
        <div className="flex gap-2">
          <Input
            id={`${id}-area`}
            name="survey-plan-area"
            inputMode="decimal"
            autoComplete="off"
            value={draft.planArea.value}
            disabled={disabled}
            onChange={(e) => api.setPlanArea({ value: e.target.value })}
            onBlur={api.leavePlanArea}
            aria-invalid={!!shown.planArea}
            data-place="planArea"
            placeholder={draft.planArea.unit === 'ha' ? 'e.g. 4.20' : 'e.g. 42000'}
            className="min-w-0 flex-1 tabular-nums"
          />
          <div className="w-24 shrink-0">
            <NativeSelect
              aria-label="Unit"
              name="survey-plan-area-unit"
              value={draft.planArea.unit}
              disabled={disabled}
              onChange={(e) => api.setPlanArea({ unit: e.target.value === 'sqm' ? 'sqm' : 'ha' })}
            >
              <option value="ha">ha</option>
              <option value="sqm">m²</option>
            </NativeSelect>
          </div>
        </div>
        <FieldError>{shown.planArea}</FieldError>
      </Field>

      <div className="flex flex-col gap-3" aria-live="polite">
        {/* Beacons in the wrong place make the area meaningless: the fix comes first (U11). */}
        {local && !misplaced(check) && (
          <ResultLineView
            line={resultLine(local.areaSqm, local.beacons.length, local.comparison)}
          />
        )}
        <CheckNotices
          check={check}
          systemLabel={system?.label ?? null}
          stateName={stateName}
          swap={swap}
          offlineLine={offlineLine}
        />
      </div>
      {paste.dialog}
    </div>
  )
}

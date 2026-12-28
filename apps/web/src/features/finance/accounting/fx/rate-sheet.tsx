import type { FxRateRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { ArrowLeftRightIcon, LoaderCircleIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { FX_COPY, rateName } from './fx-words'
import { RateFields } from './rate-fields'
import { CORRECT_IT_ID, RateRefusalNote } from './rate-refusal'
import { RATE_FORM_ID, type RateValues, rateDirty, startValues } from './rate-values'
import type { AddPreset } from './use-fx-address'
import { useRateForm } from './use-rate-form'

const SUBMIT_ID = 'fx-rate-submit'

export type RateSheetProps = {
  open: boolean
  /** Correct: the rate as the list has it now. Null to add. */
  row: FxRateRow | null
  preset?: AddPreset
  /** Correct: what Add's **Correct it** carried over (the rate and note typed there). */
  carried?: Pick<RateValues, 'rate' | 'note'>
  /** Accounting edit with every company: "already a rate" offers **Correct it** only then. */
  canChange?: boolean
  onClose: () => void
  /** `rate_exists`'s **Correct it**: that rate's own sheet, with what was typed. */
  onCorrectIt: (rateId: string, typed: RateValues) => void
  /** `rate_used`'s **Withdraw it**. */
  onWithdraw: (row: FxRateRow) => void
}

/**
 * Add rate, and Correct rate for one nobody has used (plan §7; the board's "Override rate"
 * dialog as a pattern only). A jump past 10% asks **Add anyway**; a rate already there for the
 * day offers **Correct it**. Closing with anything typed asks first.
 */
export function RateSheet(props: RateSheetProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(props.open)
  return (
    <Sheet
      open={props.open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        props.onClose()
      }}
    >
      {props.open && <Body {...props} guard={guard} height={height} />}
    </Sheet>
  )
}

function Body({
  row: liveRow,
  preset,
  carried,
  canChange = false,
  onClose,
  onCorrectIt,
  onWithdraw,
  guard,
  height,
}: RateSheetProps & { guard: Guard; height: number | null }) {
  const online = useOnline()
  const [today] = useState(todayInLagos)
  // The rate as it was when the sheet opened: a read in the background never moves it.
  const [row, setRow] = useState(liveRow)
  const [start] = useState(() => startValues(liveRow, preset, today))
  // What Add's Correct it carried shows at once, and counts as typed (closing asks first).
  const [values, setValues] = useState<RateValues>(() => ({ ...start, ...carried }))
  const rateRef = useRef<HTMLInputElement>(null)
  const discard = useDiscard(rateDirty(values, start), guard, onClose)
  const form = useRateForm({
    row,
    today,
    canChange,
    onSaved: () => {
      discard.saved()
      onClose()
    },
  })
  // "Someone changed this rate": their version comes in with the list, and the notice says what
  // it is; what was typed stays, and Save is a fresh decision at that version.
  if (form.refusal?.kind === 'stale' && liveRow && row && liveRow.version !== row.version) {
    setRow(liveRow)
    form.sawFresh(liveRow)
  }
  const refusal = form.refusal
  const jump = refusal?.kind === 'jump'
  const kind = refusal?.kind
  // A jump puts the cursor on Add anyway; "already a rate" on Correct it.
  useEffect(() => {
    if (kind === 'jump') document.getElementById(SUBMIT_ID)?.focus()
    if (kind === 'exists') document.getElementById(CORRECT_IT_ID)?.focus()
  }, [kind])
  const label = row ? (jump ? 'Save anyway' : 'Save rate') : jump ? 'Add anyway' : FX_COPY.addRate
  const leaving = (go: () => void) => () => {
    discard.saved()
    go()
  }
  return (
    <SheetFrame
      height={height}
      title={row ? `Correct the ${rateName(row)}` : FX_COPY.addRate}
      description={
        row
          ? row.used
            ? 'A record used it, so it can only be withdrawn.'
            : 'Nobody has used it yet, so it can still change.'
          : 'Offered on receipts for its day and the 7 days after.'
      }
      lead={<ArrowLeftRightIcon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        // The rate, not the first field, on a computer; phones keep the keyboard down.
        event.preventDefault()
        if (hasFinePointer()) rateRef.current?.focus()
      }}
      footer={
        <>
          <RateRefusalNote
            refusal={refusal}
            offline={!online}
            onCorrectIt={
              refusal?.kind === 'exists' && canChange
                ? leaving(() => onCorrectIt(refusal.rateId, values))
                : undefined
            }
            onWithdraw={
              refusal?.kind === 'used' && row ? leaving(() => onWithdraw(row)) : undefined
            }
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              id={SUBMIT_ID}
              type="submit"
              form={RATE_FORM_ID}
              disabled={
                form.pending ||
                !online ||
                kind === 'settled' ||
                kind === 'used' ||
                kind === 'exists' ||
                (refusal?.kind === 'stale' && !refusal.now)
              }
              aria-busy={form.pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {form.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {label}
            </Button>
          </div>
        </>
      }
    >
      <form
        id={RATE_FORM_ID}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          form.submit(values)
        }}
      >
        <RateFields
          row={row}
          values={values}
          problems={form.problems}
          today={today}
          rateRef={rateRef}
          onChange={(patch) => {
            setValues((v) => ({ ...v, ...patch }))
            form.changed(Object.keys(patch) as (keyof RateValues)[])
          }}
        />
      </form>
      {discard.dialog}
    </SheetFrame>
  )
}

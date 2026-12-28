import type { FxRateRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { BanIcon, CircleAlertIcon, LoaderCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { FX_COPY, withdrawLead, withdrawTitle } from './fx-words'
import { useWithdrawRate } from './use-withdraw-rate'

export type WithdrawSheetProps = {
  open: boolean
  row: FxRateRow | null
  onClose: () => void
  onAddRight: (row: FxRateRow) => void
  /** `rate_not_used`: nobody used it after all. */
  onCorrectIt: (row: FxRateRow) => void
}

const FORM = 'fx-withdraw'

/**
 * Withdraw a rate a record used (plan §7, decision 0077): what that changes, and **Reason**
 * (required). The rate stays in the list, struck through; the records that used it keep it.
 */
export function WithdrawSheet(props: WithdrawSheetProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(props.open)
  return (
    <Sheet
      open={props.open && props.row !== null}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        props.onClose()
      }}
    >
      {props.open && props.row && <Body {...props} row={props.row} guard={guard} height={height} />}
    </Sheet>
  )
}

function Body({
  row: liveRow,
  onClose,
  onAddRight,
  onCorrectIt,
  guard,
  height,
}: WithdrawSheetProps & { row: FxRateRow; guard: Guard; height: number | null }) {
  const online = useOnline()
  const [row, setRow] = useState(liveRow)
  const [reason, setReason] = useState('')
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const discard = useDiscard(reason.trim() !== '', guard, onClose)
  const w = useWithdrawRate(row, {
    onDone: () => {
      discard.saved()
      onClose()
    },
    onAddRight: () => onAddRight(row),
  })
  // Their version comes in with the list: the notice says what it is, and stays.
  if (w.refusal?.kind === 'stale' && liveRow.version !== row.version) {
    setRow(liveRow)
    w.sawFresh(liveRow)
  }
  const fresh = w.refusal?.kind === 'stale' && w.refusal.now !== undefined
  const problem = w.refusal?.message ?? (online ? null : FX_COPY.offline)
  const id = `${FORM}-reason`
  return (
    <SheetFrame
      height={height}
      title={withdrawTitle(row)}
      description={withdrawLead(row)}
      lead={<BanIcon aria-hidden className="size-5 text-muted-foreground" />}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (hasFinePointer()) reasonRef.current?.focus()
      }}
      footer={
        <>
          <div aria-live="polite" className="empty:hidden">
            {problem && (
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden />
                <AlertDescription className="flex flex-col items-start gap-2">
                  <span>{problem}</span>
                  {w.refusal?.kind === 'stale' && w.refusal.now && <span>{w.refusal.now}</span>}
                  {w.refusal?.kind === 'not_used' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        discard.saved()
                        onCorrectIt(row)
                      }}
                      className="max-md:h-11"
                    >
                      Correct it
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              form={FORM}
              variant="destructive"
              disabled={
                w.pending || !online || (w.refusal !== null && w.refusal.kind !== 'error' && !fresh)
              }
              aria-busy={w.pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {w.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Withdraw rate
            </Button>
          </div>
        </>
      }
    >
      <form
        id={FORM}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!w.submit(reason)) reasonRef.current?.focus()
        }}
      >
        <LabeledField
          id={id}
          label="Reason"
          hint="Kept with the rate, for whoever reads it later"
          error={w.reasonError}
        >
          <Textarea
            id={id}
            name="reason"
            ref={reasonRef}
            required
            rows={3}
            maxLength={300}
            value={reason}
            placeholder="e.g. Typed 1,975 for 1,957"
            {...describedBy(id, w.reasonError, true)}
            onChange={(e) => {
              setReason(e.target.value)
              w.clearReasonError()
              if (w.refusal?.kind === 'error') w.clearRefusal()
            }}
          />
        </LabeledField>
      </form>
      {discard.dialog}
    </SheetFrame>
  )
}

import { CALL_NOTE_MAX, dueDateText } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Sheet } from '@vento/ui/ui/sheet'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { SheetFrame } from '@/features/team/sheet-frame'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { OutcomeField, replacesText } from './log-call-outcome'
import { type CallDraft, promiseWindow } from './log-call-values'
import { useLogCall } from './use-log-call'

export type LogCallSale = {
  subscriptionId: string
  buyerName: string
  unitNumber: string
  /** What's owed: "₦12,600,000.00 · 75 days"; null when unknown. */
  owed: string | null
  /** The sale's open promise: a new call replaces it. */
  promiseOn: string | null
}

export type LogCallSheetProps = {
  open: boolean
  sale: LogCallSale | null
  /** Automatic reminders are on (only Finance view can know): say a promise pauses them. */
  remindersOn?: boolean
  onClose: () => void
}

/**
 * Log call (pattern: side sheet, plan §6, row 149): what happened as four large choices, the date
 * they promised (only for *Promised to pay*, a week ahead to start, up to 30 days), and a note.
 * Toast "Call logged". Notes are kept from the audit trail; they show only to the sales team.
 */
export function LogCallSheet({ open, sale, remindersOn = false, onClose }: LogCallSheetProps) {
  const guard: Guard = useRef(null)
  return (
    <Sheet
      open={open && sale !== null}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        onOpenAutoFocus={focusOnOpen('button[role="radio"]')}
        title="Log call"
        description={
          sale ? (
            <>
              {sale.buyerName} · {sale.unitNumber}
              {sale.owed && <span className="block tabular-nums">{sale.owed}</span>}
            </>
          ) : undefined
        }
      >
        {open && sale && (
          <CallForm sale={sale} remindersOn={remindersOn} guard={guard} onClose={onClose} />
        )}
      </SheetFrame>
    </Sheet>
  )
}

function CallForm({
  sale,
  remindersOn,
  guard,
  onClose,
}: {
  sale: LogCallSale
  remindersOn: boolean
  guard: Guard
  onClose: () => void
}) {
  const id = useId()
  const online = useOnline()
  const span = promiseWindow(todayInLagos())
  const [draft, setDraft] = useState<CallDraft>({
    outcome: '',
    promiseOn: span.suggested,
    note: '',
  })
  const discard = useDiscard(
    draft.outcome !== '' || draft.note.trim() !== '',
    guard,
    onClose,
    'sheet',
    {
      keepEditingPrimary: true,
    },
  )
  const call = useLogCall(sale.subscriptionId, () => {
    discard.saved()
    onClose()
  })
  const { problems } = call
  const promising = draft.outcome === 'promised_to_pay'
  const edit = (patch: Partial<CallDraft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    if (problems.form) call.setProblems({ ...problems, form: undefined })
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const first = await call.save(draft)
    if (first) document.getElementById(`${id}-${first === 'outcome' ? 'reached' : first}`)?.focus()
  }

  return (
    <form noValidate onSubmit={submit} className="flex min-h-full flex-col gap-5">
      <OutcomeField
        id={id}
        value={draft.outcome}
        problem={problems.outcome}
        replaces={sale.promiseOn ? replacesText(sale.buyerName, sale.promiseOn) : null}
        onChange={(outcome) => {
          edit({ outcome })
          call.setProblems({})
        }}
      />
      {promising && (
        <Field data-invalid={!!problems.promiseOn}>
          <FieldLabel htmlFor={`${id}-promiseOn`}>Promised to pay on</FieldLabel>
          <Input
            id={`${id}-promiseOn`}
            type="date"
            name="promiseOn"
            min={span.min}
            max={span.max}
            value={draft.promiseOn}
            onChange={(e) => edit({ promiseOn: e.target.value })}
            aria-invalid={!!problems.promiseOn}
            aria-describedby={`${id}-promiseOn-hint ${id}-promiseOn-error`}
            className="tabular-nums sm:w-48"
          />
          <FieldDescription id={`${id}-promiseOn-hint`}>
            Up to {dueDateText(span.max)}.
            {remindersOn &&
              draft.promiseOn &&
              ` Automatic reminders pause until ${dueDateText(draft.promiseOn)}.`}
          </FieldDescription>
          <FieldError id={`${id}-promiseOn-error`}>{problems.promiseOn}</FieldError>
        </Field>
      )}
      <Field data-invalid={!!problems.note}>
        <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={4}
          maxLength={CALL_NOTE_MAX}
          value={draft.note}
          onChange={(e) => edit({ note: e.target.value })}
          aria-invalid={!!problems.note}
          aria-describedby={`${id}-note-hint ${id}-note-error`}
          placeholder="e.g. Transfer goes out on Friday"
        />
        <FieldDescription id={`${id}-note-hint`} className="flex justify-between gap-3">
          <span>Only your sales team sees notes.</span>
          <span
            className={cn('tabular-nums', draft.note.length < CALL_NOTE_MAX - 50 && 'invisible')}
          >
            {draft.note.length}/{CALL_NOTE_MAX}
          </span>
        </FieldDescription>
        <FieldError id={`${id}-note-error`}>{problems.note}</FieldError>
      </Field>
      <SheetFooter>
        {problems.form && (
          <p role="alert" className="text-[13px] text-destructive">
            {problems.form}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={call.pending || !online}
            aria-busy={call.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {call.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Log call
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}

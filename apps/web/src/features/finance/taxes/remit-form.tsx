import { Link } from '@tanstack/react-router'
import { type RemitStart, remitReferenceMessage } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { dataString, errorReason } from '@vento/ui/lib/error-data'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { fid, RECORD_FORM_ID } from '../record/field-bits'
import { RemitFields } from './remit-fields'
import {
  paidOnProblem,
  REMIT_FIELDS,
  type RemitProblems,
  type RemitValues,
  readableDay,
  remitTouched,
  startValues,
} from './remit-values'
import { recordButtonText, remitFigureText, remitUpToText, TAXES_COPY } from './taxes-words'
import { startAccount, useRemit } from './use-remit'

type Props = {
  start: RemitStart
  /** The figure is being read again (another day picked, or after a refusal). */
  reading: boolean
  /** A day the sheet accepts: the figure is read for it. */
  onDay: (day: string | undefined) => void
  /** Whether anything differs from what the sheet opened with. */
  onTyped: (typed: boolean) => void
  refresh: () => void
  guard: { current: (() => boolean) | null }
  onClose: () => void
  /** Called once it's recorded, just before the sheet closes. */
  onRecorded: () => void
}

const REFERENCE = {
  get current() {
    return document.getElementById(fid('reference'))
  },
}

/**
 * The remittance as typed, and the figure the server works out for the day. **Record** names the
 * amount and only goes once the figure is for the day typed, with nothing refusing it; it can't
 * double-submit. The amount and count it showed go with it, so a change since is `stale`.
 */
export function RemitForm(props: Props) {
  const { start, reading, onDay, onTyped, refresh, guard, onClose, onRecorded } = props
  const online = useOnline()
  const access = useEffectiveAccess()
  const [initial] = useState(() => startValues(start, startAccount(start)))
  const [v, setValues] = useState<RemitValues>(initial)
  const [problems, setProblems] = useState<RemitProblems>({})
  const discard = useDiscard(remitTouched(v, initial), guard, onClose, 'sheet', {
    returnFocus: REFERENCE,
  })
  const remitter = useRemit(start, refresh, () => {
    discard.saved()
    onRecorded()
    onClose()
  })
  const touched = remitTouched(v, initial)
  useEffect(() => onTyped(touched), [touched, onTyped])
  if (remitter.pending) guard.current = () => false

  // The figure follows the day; one the sheet would refuse is said at the field, not asked for.
  const day = readableDay(start, v.paidOn)
  // The day it opened on is the read already here: no second request for it.
  const asked = day === initial.paidOn ? undefined : day
  useEffect(() => onDay(asked), [asked, onDay])
  const current = !reading && start.paidOn === v.paidOn
  const refusal = current ? start.blocked : null
  const dayProblem = v.paidOn === initial.paidOn ? null : paidOnProblem(start, v.paidOn)
  const shown: RemitProblems = {
    ...(refusal && { paidOn: refusal.message }),
    ...(dayProblem && { paidOn: dayProblem }),
    ...problems,
  }
  const canRecord = current && refusal === null && start.count > 0 && online && !remitter.pending

  useEffect(() => {
    if (hasFinePointer()) REFERENCE.current?.focus()
  }, [])

  const change = (patch: Partial<RemitValues>) => {
    setValues((prev) => ({ ...prev, ...patch }))
    const keys = Object.keys(patch)
    if (keys.some((k) => problems[k as keyof RemitProblems])) {
      setProblems((was) =>
        Object.fromEntries(Object.entries(was).filter(([k]) => !keys.includes(k))),
      )
    }
  }

  async function submit() {
    if (!canRecord) {
      // Nothing goes, but a missing reference is still said and focused.
      if (!v.reference.trim() && current) {
        const refused = { reference: remitReferenceMessage(start.authorityLabel) }
        setProblems(refused)
        focusFirst(RECORD_FORM_ID, REMIT_FIELDS, refused)
      }
      return
    }
    const refused = await remitter.remit(v)
    if (!refused) return
    setProblems(refused)
    focusFirst(RECORD_FORM_ID, REMIT_FIELDS, refused)
  }

  const waitingId =
    errorReason(remitter.error) === 'reversal_waiting'
      ? dataString(remitter.error, 'requestId')
      : null
  return (
    <form
      id={RECORD_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="flex flex-1 flex-col gap-4"
    >
      <div
        aria-live="polite"
        aria-busy={reading || undefined}
        className="flex flex-col gap-0.5 rounded-[10px] border bg-muted/40 px-3.5 py-3"
      >
        <p className="font-heading font-semibold text-lg tabular-nums">
          {remitFigureText(start.amount, start.count, start.vendors)}
        </p>
        <p className="text-[13px] text-muted-foreground tabular-nums">
          {reading
            ? 'Working out the payments for that day…'
            : remitUpToText(start.paidOn, start.dueOn)}
        </p>
      </div>
      <RemitFields start={start} v={v} problems={shown} change={change} />
      <SheetFooter>
        <SaveErrorAlert error={remitter.error} />
        {waitingId && access.approvals === true && (
          <Link
            to="/approvals"
            search={{ id: waitingId }}
            className="w-fit font-semibold text-[13px] text-link underline-offset-4 hover:underline"
          >
            See the request
          </Link>
        )}
        {!online && <p className="text-[13px] text-muted-foreground">{TAXES_COPY.offline}</p>}
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={discard.cancel}
            disabled={remitter.pending}
            className="shrink-0 max-md:h-12"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            aria-disabled={!canRecord || undefined}
            aria-busy={remitter.pending || reading || undefined}
            title={online ? undefined : TAXES_COPY.offline}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:h-auto max-md:min-h-12 max-md:min-w-0 max-md:flex-1 max-md:whitespace-normal max-md:py-2"
          >
            {(remitter.pending || reading) && (
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
            )}
            {recordButtonText(start.count > 0 ? start.amount : null)}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}

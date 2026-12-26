import { Link } from '@tanstack/react-router'
import type { EntryDetail } from '@vento/shared'
import { lagosTodayIso } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { CircleAlertIcon, Undo2Icon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { focusEntryAction } from './entry-menu'
import { ENTRY_WAITING_ID } from './entry-waiting'
import { ReverseForm } from './reverse-form'
import { checkReverse, type ReverseErrors } from './reverse-values'
import { REVERSE_COPY, reverseTitle } from './reverse-words'
import { SendReversal } from './send-reversal'
import { useReverse } from './use-reverse'

export type ReverseSheetProps = {
  e: EntryDetail
  open: boolean
  onClose: () => void
  /** After the request is sent: focus goes to the waiting banner. */
  onSent: () => void
}

/**
 * Reverse journal (plan §7, `pattern`: no board): what's reversed, **Date** (today) and
 * **Reason**, then the shared Send for approval, its **Why?** starting with the reason. A refusal
 * about the day lands under Date; one about the entry stays on this sheet, the entry read again.
 * What was typed stays while the page is open, closed or not.
 */
export function ReverseSheet({ e, open, onClose, onSent }: ReverseSheetProps) {
  const id = useId()
  const online = useOnline()
  const [values, setValues] = useState({ on: lagosTodayIso(), reason: '' })
  const [errors, setErrors] = useState<ReverseErrors>({})
  const [problem, setProblem] = useState<{ text: string; settled: boolean } | null>(null)
  const [sending, setSending] = useState(false)
  // Opened again (the waiting request cancelled, say): the last refusal no longer holds.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setProblem(null)
    // Closed (sent, Back, Cancel): next time it opens on the form, not the approval step.
    else setSending(false)
  }
  const dateRef = useRef<HTMLInputElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  // Sent: the sheet's opener has gone, so focus goes to the waiting banner instead.
  const sent = useRef(false)
  // Read when a sheet's close hands focus back: still open means one sheet swapped for the other.
  const shown = useRef(open)
  shown.current = open
  /**
   * Radix hands focus back once a sheet's exit has run, later than any frame we could wait: so
   * each close takes it over (deterministically) and says where it goes.
   */
  const closeFocus = (event: Event) => {
    event.preventDefault()
    if (sent.current) {
      sent.current = false
      document.getElementById(ENTRY_WAITING_ID)?.focus()
    } else if (!shown.current) focusEntryAction()
  }
  const reverse = useReverse(e, {
    onSent: () => {
      sent.current = true
      setValues({ on: lagosTodayIso(), reason: '' })
      onSent()
    },
    // Back to this sheet: the refusal belongs to its fields or to the entry itself.
    onRefused: (place, message) => {
      setSending(false)
      if (place === 'date') {
        setErrors({ on: message })
        requestAnimationFrame(() => dateRef.current?.focus())
      } else setProblem({ text: message, settled: place === 'settled' })
    },
  })

  const next = () => {
    const found = checkReverse(values, e.entryDate)
    setErrors(found)
    if (found.on) return dateRef.current?.focus()
    if (found.reason) return reasonRef.current?.focus()
    reverse.reset()
    setSending(true)
  }

  const send = (note: string) => {
    const reason = values.reason.trim()
    reverse.mutate({ entryId: e.id, on: values.on, reason, ...(note !== reason && { note }) })
  }

  return (
    <>
      <Sheet open={open && !sending} onOpenChange={(o) => !o && onClose()}>
        <SheetFrame
          title={reverseTitle(e.number)}
          description={REVERSE_COPY.lead}
          lead={<Undo2Icon aria-hidden className="size-5 text-muted-foreground" />}
          onOpenAutoFocus={(event) => {
            // The cursor goes in Reason on desktop; phones keep the keyboard down.
            event.preventDefault()
            if (hasFinePointer()) reasonRef.current?.focus()
          }}
          onCloseAutoFocus={closeFocus}
          footer={
            <>
              {problem && (
                <Alert variant="destructive" aria-live="polite">
                  <CircleAlertIcon aria-hidden />
                  <AlertDescription className="flex flex-col items-start gap-1">
                    {problem.text}
                    {problem.settled && e.reversal?.waitingRequestId && (
                      <Link
                        to="/approvals"
                        search={{ id: e.reversal.waitingRequestId }}
                        className="inline-flex min-h-11 items-center rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
                      >
                        {REVERSE_COPY.seeRequest}
                      </Link>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onClose} className="max-md:h-11">
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form={`${id}-form`}
                  disabled={problem?.settled || !online}
                  className="max-md:h-11 max-md:flex-1"
                >
                  {REVERSE_COPY.send}
                </Button>
              </div>
            </>
          }
        >
          <ReverseForm
            e={e}
            id={id}
            values={values}
            errors={errors}
            onChange={(patch) => {
              setValues((v) => ({ ...v, ...patch }))
              setErrors((old) => ({
                ...old,
                ...('on' in patch && { on: undefined }),
                ...('reason' in patch && { reason: undefined }),
              }))
              setProblem((p) => (p?.settled ? p : null))
            }}
            onSubmit={next}
            dateRef={dateRef}
            reasonRef={reasonRef}
          />
        </SheetFrame>
      </Sheet>
      <SendReversal
        e={e}
        on={values.on}
        reason={values.reason.trim()}
        open={open && sending}
        onOpenChange={(o) => !o && setSending(false)}
        pending={reverse.isPending}
        error={reverse.error}
        onSend={send}
        onCloseAutoFocus={closeFocus}
      />
    </>
  )
}

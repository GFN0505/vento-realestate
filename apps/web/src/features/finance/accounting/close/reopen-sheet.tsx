import type { CompanyLock } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { CircleAlertIcon, LockOpenIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { CLOSE_IDS, focusFirst } from './close-focus'
import { CLOSE_COPY, reopenBlockText } from './close-words'
import { ReopenFields } from './reopen-fields'
import { SendReopen } from './send-reopen'
import { useReopen } from './use-reopen'

export type ReopenSheetProps = { c: CompanyLock; open: boolean; onClose: () => void }

/**
 * Reopen months (plan §7, `pattern`: no board): **Reopen from** a locked month (later ones
 * reopen with it), what that does, and **Reason**; then the shared Send for approval. A refusal
 * about the months comes back here; what was typed stays while the page is open.
 */
export function ReopenSheet({ c, open, onClose }: ReopenSheetProps) {
  const id = useId()
  const online = useOnline()
  const latest = c.reopenable[0]?.from ?? ''
  const [picked, setPicked] = useState(latest)
  const from = c.reopenable.some((m) => m.from === picked) ? picked : latest
  const [reason, setReason] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  // The lock as it was when the sheet opened: what the reopen says it saw.
  const [seen, setSeen] = useState(c.lockedThrough)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setProblem(null)
      setSeen(c.lockedThrough)
    } else setSending(false)
  } else if (!open && seen !== c.lockedThrough) setSeen(c.lockedThrough)
  else if (open && seen !== c.lockedThrough && problem !== null) {
    // "The lock changed": once the page has the new lock, the person can look and send again.
    setSeen(c.lockedThrough)
    setProblem(null)
  }
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  // After it's asked (or reopened), the opener has gone: focus goes to what replaced it.
  const done = useRef<'sent' | 'reopened' | null>(null)
  const shown = useRef(open)
  shown.current = open
  const confirmFocus = useRef<HTMLElement | null>(null)
  const closeFocus = (event: Event) => {
    event.preventDefault()
    const was = done.current
    done.current = null
    if (was === 'sent') focusFirst('waiting', 'history')
    else if (was === 'reopened') focusFirst('month', 'history')
    // Still open means the form swapped for Send (or back): Radix's own focus is right.
    else if (!shown.current) focusFirst('reopen', 'history')
  }
  const reopen = useReopen(c, {
    onDone: (result) => {
      done.current = result.company.reopenWaiting ? 'sent' : 'reopened'
      confirmFocus.current = document.getElementById(CLOSE_IDS.month)
      setReason('')
      onClose()
    },
    onRefused: (message) => {
      setSending(false)
      setProblem(message)
    },
  })
  const blocked = c.canReopen ? null : reopenBlockText(c)
  const next = () => {
    const text = reason.trim()
    if (text.length < 3) {
      setFieldError(text ? CLOSE_COPY.reasonShort : 'Say why the months need to reopen')
      return reasonRef.current?.focus()
    }
    reopen.reset()
    setSending(true)
  }
  const send = (note: string | undefined) => {
    if (!seen) return
    const text = reason.trim()
    reopen.mutate({
      entityId: c.entityId,
      from,
      seenLockedThrough: seen,
      reason: text,
      ...(note && note !== text && { note }),
    })
  }
  const shownProblem = problem ?? blocked ?? (online ? null : CLOSE_COPY.offlineReopen)
  return (
    <>
      <Sheet open={open && !sending} onOpenChange={(o) => !o && onClose()}>
        <SheetFrame
          title={`Reopen months for ${c.companyName}`}
          lead={<LockOpenIcon aria-hidden className="size-5 text-muted-foreground" />}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            if (hasFinePointer()) reasonRef.current?.focus()
          }}
          onCloseAutoFocus={closeFocus}
          footer={
            <>
              {shownProblem && (
                <Alert variant="destructive" aria-live="polite">
                  <CircleAlertIcon aria-hidden />
                  <AlertDescription>{shownProblem}</AlertDescription>
                </Alert>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onClose} className="max-md:h-11">
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form={`${id}-form`}
                  disabled={!c.canReopen || problem !== null || !online}
                  className="max-md:h-11 max-md:flex-1"
                >
                  {CLOSE_COPY.sendForApproval}
                </Button>
              </div>
            </>
          }
        >
          <ReopenFields
            id={id}
            c={c}
            from={from}
            reason={reason}
            error={fieldError}
            reasonRef={reasonRef}
            onFrom={(v) => {
              setPicked(v)
              setProblem(null)
            }}
            onReason={(v) => {
              setReason(v)
              setFieldError(null)
            }}
            onSubmit={next}
          />
        </SheetFrame>
      </Sheet>
      {c.lockedThrough && (
        <SendReopen
          c={c}
          from={from}
          reason={reason.trim()}
          open={open && sending}
          onOpenChange={(o) => !o && setSending(false)}
          pending={reopen.isPending}
          error={reopen.error}
          onSend={send}
          onCloseAutoFocus={closeFocus}
          confirmFocus={confirmFocus}
        />
      )}
    </>
  )
}

import { type CloseChecklist, type CompanyLock, lockReasonRequiredMessage } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { LockIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { focusFirst } from './close-focus'
import { blockText, CLOSE_COPY, lockLead, lockTitle, stillOpenText } from './close-words'
import { LockBody } from './lock-body'
import { LockFooter } from './lock-footer'
import { changedKeys, coveredText } from './lock-words'
import { type LockRefusal, lockInputOf, useLock } from './use-lock'

export type LockSheetProps = {
  c: CompanyLock
  checklist: CloseChecklist
  open: boolean
  onClose: () => void
}

type Snapshot = { c: CompanyLock; list: CloseChecklist }

/**
 * Lock (board PeriodClose "Lock November 2026?"). What the sheet shows, and what the lock says
 * it saw, is the company and list as they were when it opened: a read in the background never
 * moves it to another month. After "the list changed" or "the lock moved" it takes the fresh
 * list for the same month and marks what changed; if the month got locked meanwhile it says so,
 * and the next month is only offered as a choice.
 */
export function LockSheet({ c, checklist, open, onClose }: LockSheetProps) {
  const id = useId()
  const online = useOnline()
  const [snap, setSnap] = useState<Snapshot>({ c, list: checklist })
  const [reason, setReason] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [problem, setProblem] = useState<LockRefusal | null>(null)
  const [watching, setWatching] = useState(false)
  const [covered, setCovered] = useState(false)
  const [changed, setChanged] = useState<Set<string> | null>(null)
  const [askReason, setAskReason] = useState(false)
  const [focusReason, setFocusReason] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  const through = snap.list.span.through
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setSnap({ c, list: checklist })
      setProblem(null)
      setWatching(false)
      setCovered(false)
      setChanged(null)
      setAskReason(false)
    }
  } else if (!open && (snap.c !== c || snap.list !== checklist)) {
    setSnap({ c, list: checklist })
  } else if (open && watching && (snap.c !== c || snap.list !== checklist)) {
    if (c.lockedThrough && c.lockedThrough >= through) {
      setCovered(true)
      setProblem(null)
      setWatching(false)
    } else if (checklist !== snap.list && checklist.span.through === through) {
      setChanged(changedKeys(snap.list.items, checklist.items))
      setSnap({ c, list: checklist })
      setWatching(false)
    } else if (snap.c !== c) setSnap({ c, list: snap.list })
  }
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (focusReason) reasonRef.current?.focus()
  }, [focusReason])
  const locked = useRef(false)
  const { list } = snap
  const span = list.span
  const canLock = snap.c.canLock && !covered
  const needsReason = (list.open > 0 || askReason) && canLock
  const lock = useLock(snap.c, {
    onLocked: () => {
      locked.current = true
      setReason('')
      onClose()
    },
    onRefused: (r) => {
      if (r.place === 'reason') {
        // Asked for a reason the list didn't show: the field appears, the list is read again.
        setAskReason(true)
        setWatching(true)
        setFieldError(r.message)
        setFocusReason((n) => n + 1)
        return
      }
      setProblem(r)
      setWatching(r.place === 'again')
    },
  })

  const submit = () => {
    if (lock.isPending || !canLock) return
    const text = reason.trim()
    if (needsReason && text.length < 3) {
      setFieldError(text ? CLOSE_COPY.reasonShort : lockReasonRequiredMessage(list.open))
      setFocusReason((n) => n + 1)
      return
    }
    setProblem(null)
    lock.mutate(lockInputOf(snap.c, list, needsReason ? text : undefined))
  }

  const nextOffered = covered && c.canLock && checklist.span.through > through
  const shown = covered
    ? coveredText(c, span)
    : (problem?.message ??
      (snap.c.canLock ? (online ? null : CLOSE_COPY.offline) : blockText(snap.c, through)))
  return (
    <Sheet open={open} onOpenChange={(o) => !o && !lock.isPending && onClose()}>
      <SheetFrame
        title={lockTitle(span, snap.c.companyName)}
        description={lockLead(span)}
        lead={<LockIcon aria-hidden className="size-5 text-muted-foreground" />}
        onOpenAutoFocus={(event) => {
          // The reason when one is needed, on desktop; otherwise the sheet itself (SheetFrame).
          event.preventDefault()
          if (needsReason && hasFinePointer()) reasonRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          // Radix hands focus back after the slide-out; this says where, every time.
          event.preventDefault()
          if (locked.current) {
            locked.current = false
            focusFirst('month', 'title')
          } else focusFirst('lock', 'month', 'title')
        }}
        footer={
          <LockFooter
            formId={`${id}-form`}
            span={span}
            message={shown}
            pending={lock.isPending}
            disabled={!canLock || problem?.place === 'settled' || !online}
            next={
              nextOffered
                ? {
                    span: checklist.span,
                    take: () => {
                      setSnap({ c, list: checklist })
                      setCovered(false)
                      setChanged(null)
                    },
                  }
                : null
            }
            onCancel={onClose}
          />
        }
      >
        <LockBody
          id={id}
          list={list}
          openText={stillOpenText(list.open)}
          changed={changed}
          needsReason={needsReason}
          reason={reason}
          fieldError={fieldError}
          reasonRef={reasonRef}
          onReason={(v) => {
            setReason(v)
            setFieldError(null)
          }}
          onSubmit={submit}
        />
      </SheetFrame>
    </Sheet>
  )
}

import { type CloseOverview, type LockManyResult, lockReasonRequiredMessage } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LockIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { focusFirst } from './close-focus'
import { CLOSE_COPY } from './close-words'
import { LockManyBody } from './lock-many-body'
import { LockManyFooter } from './lock-many-footer'
import { LockManyResultList } from './lock-many-result'
import {
  headerWhyText,
  lockManyLead,
  lockManyTitle,
  OVERVIEW_COPY,
  RESULT_TITLE,
} from './overview-words'
import { type LockManyPlan, type LockManyRefusal, lockManyPlan, useLockMany } from './use-lock-many'
import type { RowList } from './use-overview-lists'

export type LockManySheetProps = {
  overview: CloseOverview
  lists: ReadonlyMap<string, RowList>
  open: boolean
  onClose: () => void
}

/**
 * Lock many (plan §7 "All companies", board PeriodClose "Lock November 2026?"). Frozen on what it
 * saw when it opened, as the single Lock sheet is: a read in the background never changes the
 * month, the companies or their open counts, and the reason stays through any refusal. Once
 * every company has answered, the sheet shows what happened to each until it's closed.
 */
export function LockManySheet({ overview, lists, open, onClose }: LockManySheetProps) {
  const id = useId()
  const online = useOnline()
  const [plan, setPlan] = useState<LockManyPlan | null>(null)
  const [reason, setReason] = useState('')
  // The month-end the reason was typed for: a reason never carries into another month.
  const [reasonFor, setReasonFor] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [problem, setProblem] = useState<LockManyRefusal | null>(null)
  const [result, setResult] = useState<LockManyResult | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    // Each opening looks again; the reason typed last time stays. Closing keeps everything, so
    // the sheet slides out showing what it showed.
    if (open) {
      setPlan(null)
      setProblem(null)
      setResult(null)
      setFieldError(null)
    }
  }
  // The first complete look while open is the one the sheet keeps.
  const ready = open && !plan ? lockManyPlan(overview, lists) : null
  if (ready) {
    setPlan(ready)
    if (reasonFor && reasonFor !== ready.through) {
      setReason('')
      setReasonFor(null)
    }
  }

  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const resultRef = useRef<HTMLHeadingElement>(null)
  const [focusReason, setFocusReason] = useState(0)
  useEffect(() => {
    if (focusReason) reasonRef.current?.focus()
  }, [focusReason])
  useEffect(() => {
    if (result) resultRef.current?.focus()
  }, [result])
  // Read when the answer lands: the sheet shows it itself while open, so no toast covers it.
  const openRef = useRef(open)
  openRef.current = open

  const many = useLockMany({
    showing: () => openRef.current,
    onDone: (r, sent) => {
      setResult(r)
      // The reason goes once every company that needed it is locked; else it waits for next time.
      const needed = new Set(
        sent.plan.lock.filter((l) => l.list.open > 0).map((l) => l.row.entityId),
      )
      if (!r.results.some((x) => needed.has(x.entityId) && x.outcome === 'skipped')) {
        setReason('')
        setReasonFor(null)
      }
    },
    onRefused: setProblem,
  })
  const needsReason = (plan?.open ?? 0) > 0
  const submit = () => {
    if (!plan || many.isPending || plan.lock.length === 0) return
    const text = reason.trim()
    if (needsReason && text.length < 3) {
      setFieldError(text ? CLOSE_COPY.reasonShort : lockReasonRequiredMessage(plan.open))
      setFocusReason((n) => n + 1)
      return
    }
    setProblem(null)
    many.mutate({ plan, ...(needsReason && { reason: text }) })
  }

  const label = plan?.label ?? overview.label ?? ''
  const through = plan?.through ?? overview.through ?? ''
  // Nothing to send, and not because a checklist failed: the sheet only says why.
  const nothing = plan !== null && plan.lock.length === 0 && !plan.skip.some((s) => s.failed)
  const lead = result
    ? undefined
    : nothing
      ? (headerWhyText(overview, 0) ?? OVERVIEW_COPY.noneToLock)
      : lockManyLead({ from: plan?.from ?? through, through })
  // Offline first: an older refusal is no use while nothing can be sent.
  const message = !online && !result ? OVERVIEW_COPY.offline : (problem?.message ?? null)
  return (
    <Sheet open={open} onOpenChange={(o) => !o && !many.isPending && onClose()}>
      <SheetFrame
        title={result ? RESULT_TITLE : lockManyTitle(label)}
        description={lead}
        lead={<LockIcon aria-hidden className="size-5 text-muted-foreground" />}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (needsReason && hasFinePointer()) reasonRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          focusFirst('lockMany', 'title')
        }}
        footer={
          <LockManyFooter
            formId={`${id}-form`}
            through={through}
            plan={plan}
            message={message}
            done={result !== null || nothing}
            doneLabel={result ? OVERVIEW_COPY.done : OVERVIEW_COPY.close}
            pending={many.isPending}
            disabled={!plan || plan.lock.length === 0 || !online || problem?.retry === false}
            onCancel={onClose}
          />
        }
      >
        {result && plan ? (
          <LockManyResultList
            result={result}
            through={plan.through}
            notSent={plan.skip}
            headingRef={resultRef}
          />
        ) : plan ? (
          <LockManyBody
            id={id}
            plan={plan}
            reason={reason}
            fieldError={fieldError}
            reasonRef={reasonRef}
            onReason={(v) => {
              setReason(v)
              setReasonFor(plan.through)
              setFieldError(null)
            }}
            onSubmit={submit}
          />
        ) : (
          <div aria-busy className="flex flex-col gap-2">
            <span className="sr-only">{OVERVIEW_COPY.loading}</span>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} aria-hidden className="h-9 w-full" />
            ))}
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}

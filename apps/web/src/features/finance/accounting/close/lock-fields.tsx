import { type CloseCheck, type MonthSpan, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { FieldError } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { type RefObject, useEffect, useRef } from 'react'
import { CLOSE_COPY, daysText, lockDeliveriesText, lockReasonLabel } from './close-words'

/** The board's three lines: what stops, what still works, and how a month comes back. */
export function LockFacts({ span }: { span: MonthSpan }) {
  const rows: [string, string][] = [
    [CLOSE_COPY.stops, `Anything dated ${daysText(span)}`],
    [CLOSE_COPY.stillAllowed, CLOSE_COPY.stillAllowedValue],
    [CLOSE_COPY.reopening, CLOSE_COPY.reopeningValue],
  ]
  return (
    <div className="flex flex-col gap-2">
      <dl className="flex flex-col divide-y">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-2 first:pt-0">
            <dt className="shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 text-right font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">{lockDeliveriesText(span)}</p>
    </div>
  )
}

type ReasonProps = {
  id: string
  /** Open (or unchecked) items: the label says how many. */
  open: number
  value: string
  error: string | null
  inputRef: RefObject<HTMLTextAreaElement | null>
  onChange: (value: string) => void
  /** Under the box; the single lock's "The approver and the history see this." by default. */
  hint?: string
}

/** **Reason to lock with 2 open items**: required, kept through a refusal. */
export function ReasonField({ id, open, value, error, inputRef, onChange, hint }: ReasonProps) {
  // The error sits under the box: on a short phone the keyboard can hide it, so it's brought
  // into view whenever it changes.
  const errorRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [error])
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold text-sm">
        {open > 0 ? lockReasonLabel(open) : CLOSE_COPY.reasonToLock}
      </label>
      <Textarea
        ref={inputRef}
        id={id}
        name="reason"
        rows={3}
        required
        maxLength={500}
        autoComplete="off"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // ⌘↵ locks from the box; a plain Enter is a new line.
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.currentTarget.form?.requestSubmit()
          }
        }}
      />
      {error ? (
        <FieldError ref={errorRef} id={`${id}-error`} role="alert">
          {error}
        </FieldError>
      ) : (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint ?? CLOSE_COPY.reasonHint}
        </p>
      )}
    </div>
  )
}

/** The open (or uncheckable) items, each with its figure; what moved since the last look marked. */
export function OpenItems({
  items,
  changed,
}: {
  items: readonly CloseCheck[]
  changed: ReadonlySet<string> | null
}) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((i) => (
        <li key={i.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-muted-foreground">
            <span className="[overflow-wrap:anywhere]">{i.title}</span>
            {changed?.has(i.key) && <StatusBadge tone="blue">{CLOSE_COPY.changed}</StatusBadge>}
          </span>
          <span className="text-right font-medium tabular-nums">
            {i.amount !== null ? moneyText(i.amount, 'NGN') : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}

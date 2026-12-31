import { Link } from '@tanstack/react-router'
import { lagosTodayIso, REQUERY_ASKED_MESSAGE, requeryFoundMessage } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { FieldError } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Sheet } from '@vento/ui/ui/sheet'
import { CircleAlertIcon, CircleCheckIcon, ClockIcon, LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { RequerySheetProps } from './requery-lazy'
import { askedAbout, paidOnError, paidOnHint, REQUERY_COPY, requeryWhat } from './requery-words'
import { useRequery } from './use-requery'

const link =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * Check for a missed transfer (Finance slice 12 plan §2 rule 14, §7; `pattern`, no board): the
 * buyer says they paid and no receipt came. Pick the day (today first), **Ask Paystack**, and the
 * answer shows here and as a toast: Paystack is checking, or the receipt it found. Paystack can
 * be asked once every 10 minutes, so the button waits with the time in its words.
 */
export function RequerySheet({ open, s, onClose }: RequerySheetProps) {
  const id = useId()
  const online = useOnline()
  const today = lagosTodayIso()
  const [paidOn, setPaidOn] = useState(today)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const dateRef = useRef<HTMLInputElement>(null)
  const requery = useRequery(s.id, open)
  const r = requery.result
  // Each opening starts clean (today, no answer); Paystack's wait carries over.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPaidOn(today)
      setFieldError(null)
      requery.reset()
    }
  }
  const shownField = fieldError ?? (requery.problem?.field ? requery.problem.message : null)
  const below = requery.problem && !requery.problem.field ? requery.problem.message : null
  const submit = () => {
    const error = paidOnError(paidOn, today, s)
    setFieldError(error)
    if (error) return dateRef.current?.focus()
    void requery.ask(paidOn)
  }
  const hint = `${id}-hint`
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetFrame
        title={REQUERY_COPY.title}
        description={requeryWhat(s.buyer.name)}
        className="sm:w-[min(100vw,440px)]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (hasFinePointer()) dateRef.current?.focus()
        }}
        // Opened from the address, not a Radix trigger: focus goes back to the ⋯ by hand.
        onCloseAutoFocus={(event) => {
          const more = document.querySelector<HTMLElement>('[data-requery-trigger]')
          if (!more) return
          event.preventDefault()
          more.focus()
        }}
        footer={
          <>
            <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
              {below && (
                <Alert variant="destructive">
                  <CircleAlertIcon aria-hidden />
                  <AlertDescription>{below}</AlertDescription>
                </Alert>
              )}
              {!below && requery.tooSoon && (
                <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
                  <ClockIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {requery.tooSoon}
                </p>
              )}
              {!online && !below && (
                <p className="text-[13px] text-muted-foreground">{REQUERY_COPY.offline}</p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose} className="max-md:h-11">
                {r ? REQUERY_COPY.close : REQUERY_COPY.cancel}
              </Button>
              <Button
                type="submit"
                form={`${id}-form`}
                disabled={requery.pending || requery.tooSoon !== null || !online}
                aria-busy={requery.pending || undefined}
                className="max-md:h-11 max-md:flex-1"
              >
                {requery.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
                {requery.pending ? REQUERY_COPY.asking : REQUERY_COPY.ask}
              </Button>
            </div>
          </>
        }
      >
        <form
          id={`${id}-form`}
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
          className="flex flex-col gap-1.5"
        >
          <label htmlFor={`${id}-on`} className="font-semibold text-sm">
            {REQUERY_COPY.paidOn}
          </label>
          <Input
            ref={dateRef}
            id={`${id}-on`}
            name="paidOn"
            type="date"
            required
            min={s.subscribedOn}
            max={today}
            value={paidOn}
            onChange={(event) => {
              setPaidOn(event.target.value)
              setFieldError(null)
              requery.clearProblem()
            }}
            onBlur={() => paidOn && setFieldError(paidOnError(paidOn, today, s))}
            aria-invalid={shownField ? true : undefined}
            aria-describedby={shownField ? `${id}-error` : hint}
            className="h-11 w-full tabular-nums sm:w-48 md:h-11"
          />
          {shownField ? (
            <FieldError id={`${id}-error`} role="alert">
              {shownField}
            </FieldError>
          ) : (
            <p id={hint} className="text-muted-foreground text-xs">
              {paidOnHint(s.buyer.name)}
            </p>
          )}
        </form>
        <div aria-live="polite">{r && <Answer r={r} />}</div>
      </SheetFrame>
    </Sheet>
  )
}

/** What Paystack did: checking (it arrives as a webhook), or the receipts already found. */
function Answer({ r }: { r: NonNullable<ReturnType<typeof useRequery>['result']> }) {
  return (
    <div className="flex items-start gap-2.5 rounded-[10px] border bg-muted/40 px-3.5 py-3 text-[13px]">
      <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-emerald-fg" />
      <p className="min-w-0 leading-relaxed">
        {r.kind === 'found' ? (
          <>
            <span className="font-semibold">
              {requeryFoundMessage(r.receipts.map((x) => x.number))}
            </span>{' '}
            {r.receipts.map((x, i) => (
              <span key={x.id}>
                {i > 0 && ' · '}
                <Link
                  to="/finance/receipts/{-$receiptId}"
                  params={{ receiptId: x.id }}
                  preload="intent"
                  className={link}
                >
                  Open {x.number}
                </Link>
              </span>
            ))}
          </>
        ) : (
          <span className="font-semibold">{REQUERY_ASKED_MESSAGE}</span>
        )}
        <br />
        <span className="text-muted-foreground text-xs">{askedAbout(r.paidOn)}</span>
      </p>
    </div>
  )
}

import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, LoaderCircleIcon, LockIcon } from 'lucide-react'
import { lockManyLabel, lockMonthLabel } from './overview-words'
import type { LockManyPlan } from './use-lock-many'

type Props = {
  formId: string
  /** The month-end being locked (the plan's once it's frozen). */
  through: string
  plan: LockManyPlan | null
  /** A whole-call refusal, or offline. */
  message: string | null
  /** The answer is in, or there's nothing to lock: one button closes the sheet. */
  done: boolean
  /** That button's word: Done after an answer, Close when nothing could be sent. */
  doneLabel: string
  pending: boolean
  disabled: boolean
  onCancel: () => void
}

export function LockManyFooter({
  formId,
  through,
  plan,
  message,
  done,
  doneLabel,
  pending,
  disabled,
  onCancel,
}: Props) {
  if (done) {
    return (
      <div className="flex justify-end">
        <Button onClick={onCancel} className="max-md:h-11 max-md:flex-1">
          {doneLabel}
        </Button>
      </div>
    )
  }
  const label =
    plan && plan.lock.length > 0
      ? lockManyLabel(plan.through, plan.lock.length)
      : lockMonthLabel(through)
  return (
    <>
      {message && (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={pending} className="max-md:h-11">
          Cancel
        </Button>
        <Button
          type="submit"
          form={formId}
          variant="destructive"
          disabled={disabled || pending}
          aria-busy={pending || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <LockIcon aria-hidden />
          )}
          {pending ? 'Locking…' : label}
        </Button>
      </div>
    </>
  )
}

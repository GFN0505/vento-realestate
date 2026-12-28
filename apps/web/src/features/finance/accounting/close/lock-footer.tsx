import type { MonthSpan } from '@vento/shared'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, LoaderCircleIcon, LockIcon } from 'lucide-react'
import { lockLabel } from './close-words'
import { lockInsteadText } from './lock-words'

type Props = {
  formId: string
  span: MonthSpan
  /** A refusal, why it can't lock, or that the month got locked meanwhile. */
  message: string | null
  pending: boolean
  disabled: boolean
  /** The next month, offered only once this one got locked under the sheet. */
  next: { span: MonthSpan; take: () => void } | null
  onCancel: () => void
}

export function LockFooter({ formId, span, message, pending, disabled, next, onCancel }: Props) {
  return (
    <>
      {message && (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription className="flex flex-col items-start gap-1">
            {message}
            {next && (
              <Button variant="link" onClick={next.take} className="h-auto min-h-11 p-0 md:min-h-8">
                {lockInsteadText(lockLabel(next.span))}
              </Button>
            )}
          </AlertDescription>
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
          {pending ? 'Locking…' : lockLabel(span)}
        </Button>
      </div>
    </>
  )
}

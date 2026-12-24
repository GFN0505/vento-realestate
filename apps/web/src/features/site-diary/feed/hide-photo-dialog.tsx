import { useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { Textarea } from '@vento/ui/ui/textarea'
import { useRef, useState } from 'react'
import { FieldError } from '../form/choice-chips'
import { hidePhoto } from './entry-changes'

const REASON_MIN = 3
const REASON_MAX = 300

/** The reason's problem in the schema's words, or null. */
export function reasonProblem(reason: string): string | null {
  const t = reason.trim()
  if (t.length < REASON_MIN) return 'Say why you’re hiding it, e.g. a worker’s face is visible'
  if (t.length > REASON_MAX) return 'Use 300 characters or fewer'
  return null
}

type Props = { photoId: string | null; onClose: () => void }

/**
 * Hide a photo with a reason (NDPA, decision 0032): nobody sees it, here or anywhere, until it's
 * restored. The file is kept. Focus starts in the reason; Enter in it doesn't hide by accident.
 */
export function HidePhotoDialog({ photoId, onClose }: Props) {
  const queryClient = useQueryClient()
  const field = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  function close() {
    setReason('')
    setError(null)
    onClose()
  }

  async function confirm() {
    const problem = reasonProblem(reason)
    setError(problem)
    if (problem || !photoId) {
      field.current?.focus()
      return
    }
    setPending(true)
    const done = await hidePhoto(queryClient, photoId, reason)
    setPending(false)
    // A refusal keeps the reason typed, so it can be tried again.
    if (done) close()
  }

  return (
    <ConfirmDialog
      open={photoId !== null}
      onOpenChange={(open) => !open && close()}
      title="Hide this photo?"
      confirmLabel="Hide photo"
      destructive
      pending={pending}
      initialFocus={field}
      onConfirm={() => void confirm()}
      extra={
        <div className="flex flex-col gap-1.5">
          <label htmlFor="hide-photo-reason" className="font-semibold text-[13px]">
            Reason
          </label>
          <Textarea
            ref={field}
            id="hide-photo-reason"
            name="reason"
            rows={2}
            maxLength={REASON_MAX + 50}
            autoComplete="off"
            placeholder="e.g. A worker’s face is visible"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => reason && setError(reasonProblem(reason))}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'hide-photo-reason-error' : undefined}
          />
          <FieldError id="hide-photo-reason-error" message={error ?? undefined} />
        </div>
      }
    >
      Nobody will see it, here or anywhere in Vento Real Estate, until it’s restored. The file is
      kept.
    </ConfirmDialog>
  )
}

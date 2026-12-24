import { PROCUREMENT_REASON_MAX, PROCUREMENT_REASON_MIN } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { type ReactNode, useId, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'

type Props = {
  open: boolean
  onClose: () => void
  /** Asks: "Close PO-0007?" */
  title: string
  /** The consequence, in one or two sentences. */
  children: ReactNode
  /** Repeats the action: "Close PO". */
  confirmLabel: string
  /** The reason field's example: "10 torn bags not replaced". */
  example: string
  /** The words when no reason was given; "Say why, e.g. {example}" by default. */
  emptyMessage?: string
  /** Red for what can't be undone (cancelling); closing keeps the default. */
  destructive?: boolean
  /** Sends it; a refusal stays in the dialog with the reason kept. */
  onConfirm: (reason: string) => Promise<unknown>
}

/**
 * Close PO, Cancel PO and Cancel request (plan §9, `ConfirmDialog` with a reason of 3–300
 * characters): the title asks, the body says what happens, **Keep** returns. Money waits for
 * the server: nothing changes on screen until it answers.
 */
export function ReasonDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel,
  example,
  destructive = true,
  emptyMessage,
  onConfirm,
}: Props) {
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  function close() {
    setReason('')
    setProblem(null)
    setError(null)
    onClose()
  }

  async function confirm() {
    const text = reason.trim()
    if (text.length < PROCUREMENT_REASON_MIN) {
      setProblem(text.length === 0 && emptyMessage ? emptyMessage : `Say why, e.g. ${example}`)
      field.current?.focus()
      return
    }
    setProblem(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    setError(null)
    try {
      await onConfirm(text)
      close()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && close()}
      title={title}
      confirmLabel={confirmLabel}
      cancelLabel="Keep"
      destructive={destructive}
      pending={pending}
      initialFocus={field}
      onConfirm={() => void confirm()}
      extra={
        <div className="flex flex-col gap-3">
          <Field data-invalid={!!problem}>
            <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
            <Textarea
              ref={field}
              id={`${id}-reason`}
              name="reason"
              rows={2}
              maxLength={PROCUREMENT_REASON_MAX}
              value={reason}
              placeholder={example.charAt(0).toUpperCase() + example.slice(1)}
              aria-invalid={!!problem}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(e) => setReason(e.target.value)}
            />
            <FieldError id={`${id}-problem`}>{problem}</FieldError>
          </Field>
          <SaveErrorAlert error={error} />
        </div>
      }
    >
      {children}
    </ConfirmDialog>
  )
}

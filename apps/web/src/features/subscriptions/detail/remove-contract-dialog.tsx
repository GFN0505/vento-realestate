import { useQueryClient } from '@tanstack/react-query'
import { removeContractInput } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { apiErrorMessage, isHandledElsewhere, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { client } from '@/lib/orpc'
import { removeBody, removedToast } from './contract-words'
import { useOpenerFocus } from './use-opener-focus'

export type RemoveTarget = {
  id: string
  versionNo: number
  /** The version the card shows as current. */
  current: boolean
  /** What becomes current, when this one is (null: none left; undefined: not known yet). */
  next: number | null | undefined
}

type Props = {
  target: RemoveTarget
  onClose: () => void
  /** After a removal: where focus goes (the button that opened it may be gone). */
  onRemoved?: () => void
}

/**
 * Remove this version (owners and admins, question 8): a wrong upload is hidden, never deleted.
 * **Why?** is required and kept in the history; the confirm says what becomes current.
 */
export function RemoveContractDialog({ target, onClose, onRemoved }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [reasonProblem, setReasonProblem] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  useOpenerFocus()

  async function remove() {
    if (pending) return
    const parsed = removeContractInput.safeParse({ id: target.id, reason })
    if (!parsed.success) {
      const issue = parsed.error.issues.find((i) => i.path[0] === 'reason')
      setReasonProblem(issue?.message ?? 'Say why, in a few words')
      reasonRef.current?.focus()
      return
    }
    if (!connection.isOnline()) return setProblem(OFFLINE_SAVE_ERROR)
    setPending(true)
    setProblem(null)
    try {
      await client.sales.contracts.remove(parsed.data)
      invalidateSales(queryClient)
      toast.success(removedToast(target.versionNo), SALES_TOAST)
      onRemoved?.()
      onClose()
    } catch (error) {
      if (!isHandledElsewhere(error)) setProblem(apiErrorMessage(error))
      invalidateSales(queryClient)
    } finally {
      setPending(false)
    }
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Remove contract v${target.versionNo}?`}
      confirmLabel={`Remove v${target.versionNo}`}
      destructive
      pending={pending}
      initialFocus={reasonRef}
      onConfirm={() => void remove()}
      extra={
        <div className="flex flex-col gap-3">
          <Field data-invalid={!!reasonProblem}>
            <FieldLabel htmlFor={`${id}-reason`}>Why?</FieldLabel>
            <Textarea
              ref={reasonRef}
              id={`${id}-reason`}
              name="reason"
              rows={2}
              maxLength={300}
              value={reason}
              placeholder="e.g. Another buyer's contract"
              aria-invalid={!!reasonProblem}
              aria-describedby={reasonProblem ? `${id}-reason-error` : undefined}
              onChange={(event) => {
                setReason(event.target.value)
                if (reasonProblem) setReasonProblem(null)
              }}
            />
            <FieldError id={`${id}-reason-error`} role="alert">
              {reasonProblem}
            </FieldError>
          </Field>
          <p role="alert" className="text-[13px] text-destructive empty:hidden">
            {problem}
          </p>
        </div>
      }
    >
      {removeBody(target.versionNo, target.next, target.current)}
    </ConfirmDialog>
  )
}

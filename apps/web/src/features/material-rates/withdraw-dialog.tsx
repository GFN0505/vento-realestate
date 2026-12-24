import { useQueryClient } from '@tanstack/react-query'
import { type RateRow, withdrawRateInput } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { type RefObject, useId, useRef, useState } from 'react'
import { withdrawRate } from './material-changes'
import { naira } from './rates-words'

type Props = {
  rate: RateRow | null
  onDone: () => void
  /** The Withdraw button that opened it: focus goes back there (N9). */
  returnFocus: RefObject<HTMLElement | null>
}

/**
 * Withdraw a wrong rate (question 10): rates are never edited, so a wrong one leaves *Latest*
 * with a reason and stays in the history struck through. Undo brings it back.
 */
export function WithdrawDialog({ rate, onDone, returnFocus }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const field = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function confirm() {
    if (!rate) return
    const parsed = withdrawRateInput.safeParse({ id: rate.id, reason })
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Say why')
      field.current?.focus()
      return
    }
    setPending(true)
    const ok = await withdrawRate(queryClient, rate.id, parsed.data.reason)
    setPending(false)
    if (ok) {
      setReason('')
      setProblem(null)
      onDone()
    }
  }

  return (
    <ConfirmDialog
      open={rate !== null}
      onOpenChange={(open) => {
        if (open) return
        setProblem(null)
        onDone()
      }}
      title={rate ? `Withdraw ${naira(rate.rate)} from ${rate.supplierName ?? 'the history'}?` : ''}
      confirmLabel="Withdraw rate"
      destructive
      pending={pending}
      initialFocus={field}
      returnFocus={returnFocus}
      onConfirm={() => void confirm()}
      extra={
        <Field data-invalid={!!problem}>
          <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
          <Textarea
            ref={field}
            id={`${id}-reason`}
            rows={2}
            value={reason}
            placeholder="Typed 98,000 for 9,800"
            aria-invalid={!!problem}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(e) => setReason(e.target.value)}
          />
          <FieldError id={`${id}-problem`}>{problem}</FieldError>
        </Field>
      }
    >
      It leaves the latest price and stays in the history, struck through, with your reason.
    </ConfirmDialog>
  )
}

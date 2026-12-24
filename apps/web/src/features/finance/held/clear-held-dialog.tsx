import { useQueryClient } from '@tanstack/react-query'
import {
  CLEAR_NOTE_MAX,
  CLEAR_NOTE_MIN,
  type Currency,
  HOLD_REASON_LABELS,
  type HoldReason,
  moneyText,
} from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { client, orpc } from '@/lib/orpc'

/** What the dialog says about the held receipt: from the receipt or Compliance's held row. */
export type HeldReceipt = {
  id: string
  number: string
  amount: string
  currency: Currency
  buyerName: string
  recordedByName: string
  reason: HoldReason
}

type Props = {
  receipt: HeldReceipt | null
  onClose: () => void
}

/** "RCT-0040 cleared · receipt emailed" (spec *UI copy*), or what happened to the email. */
function clearedToast(number: string, emailed: 'sent' | 'failed' | 'skipped') {
  if (emailed === 'sent') return toast.success(`${number} cleared · receipt emailed`)
  if (emailed === 'failed')
    return toast.warning(`${number} cleared. The receipt wasn't emailed. Share it or try again.`)
  return toast.success(`${number} cleared`)
}

/**
 * Clear held cash (`pattern`: ConfirmDialog with a note). Compliance edit, not whoever recorded
 * it or the sale's agent: those see the refusal in place of **Clear** and never get here. The
 * receipt is issued and emailed once cleared.
 */
export function ClearHeldDialog({ receipt, onClose }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const box = useRef<HTMLTextAreaElement>(null)
  // The last receipt stays on screen while the dialog closes.
  const [shown, setShown] = useState(receipt)
  if (receipt && receipt !== shown) setShown(receipt)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  async function clear() {
    if (!shown || pending) return
    if (note.trim().length < CLEAR_NOTE_MIN) {
      setProblem('Add a note on what you checked')
      box.current?.focus()
      return
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.heldCash.clear({ id: shown.id, note: note.trim() })
      await Promise.all(
        [orpc.finance.key(), orpc.sales.subscriptions.key()].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      clearedToast(shown.number, out.emailed)
      setNote('')
      onClose()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <ConfirmDialog
      open={receipt !== null}
      onOpenChange={(open) => {
        if (open) return
        setError(null)
        setProblem(null)
        // A note is about one receipt: the next one starts empty.
        setNote('')
        onClose()
      }}
      title={`Clear held cash, ${shown?.number ?? 'this receipt'}`}
      confirmLabel="Clear and send receipt"
      pending={pending}
      initialFocus={box}
      onConfirm={() => void clear()}
      extra={
        <div className="flex flex-col gap-3">
          <Field data-invalid={problem ? true : undefined}>
            <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
            <Textarea
              ref={box}
              id={`${id}-note`}
              name="note"
              rows={3}
              maxLength={CLEAR_NOTE_MAX}
              value={note}
              placeholder="e.g. Teller slip and ID seen; source of funds explained"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${id}-error` : undefined}
              onChange={(e) => {
                setNote(e.target.value)
                if (e.target.value.trim().length >= CLEAR_NOTE_MIN) setProblem(null)
              }}
            />
            <FieldError id={`${id}-error`} role="alert">
              {problem}
            </FieldError>
          </Field>
          <SaveErrorAlert error={error} />
        </div>
      }
    >
      {shown &&
        `${moneyText(shown.amount, shown.currency)} cash from ${shown.buyerName}, recorded by ${shown.recordedByName} (${HOLD_REASON_LABELS[shown.reason].toLowerCase()}). It already counts on the balance; clearing issues the receipt and emails it.`}
    </ConfirmDialog>
  )
}

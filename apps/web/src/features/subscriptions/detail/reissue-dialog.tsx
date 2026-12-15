import { reissueAllocationInput, type SubscriptionDetail } from '@vento/shared'
import { useId, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { client } from '@/lib/orpc'
import { latestVersion, reissueBody, reissuedToast } from './allocation-words'
import { useAllocate } from './use-allocate'
import { useOpenerFocus } from './use-opener-focus'

export type ReissueDialogProps = {
  s: SubscriptionDetail
  onClose: () => void
  onShare: (version: number) => void
}

/**
 * Reissue letter (plan §6, question 6): the allocation letter's next version under the same AL
 * number, with today's payments and the project's current terms. **Why?** is required and kept
 * in the history; the version cap is said up front. The allocation itself never changes.
 */
export function ReissueDialog({ s, onClose, onShare }: ReissueDialogProps) {
  const id = useId()
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [email, setEmail] = useState(true)
  const [reasonProblem, setReasonProblem] = useState<string | null>(null)
  useOpenerFocus()
  const reissue = useAllocate(s, (out) => reissuedToast(out.letter, s.buyer.name, email), onShare)
  const latest = latestVersion(s.allocationLetters)
  const name = s.allocationLetters[0]?.number ?? 'the allocation letter'

  async function submit() {
    const parsed = reissueAllocationInput.safeParse({
      id: s.id,
      expectedVersion: s.version,
      reason,
      emailLetter: email,
    })
    if (!parsed.success) {
      const issue = parsed.error.issues.find((i) => i.path[0] === 'reason')
      setReasonProblem(issue?.message ?? 'Say why, in a few words')
      reasonRef.current?.focus()
      return
    }
    const done = await reissue.run(() => client.sales.subscriptions.reissueAllocation(parsed.data))
    if (done) onClose()
  }

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Reissue ${name}?`}
      confirmLabel="Reissue letter"
      pending={reissue.pending}
      initialFocus={reasonRef}
      onConfirm={() => void submit()}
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
              placeholder="e.g. Buyer's address corrected"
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
          <label
            htmlFor={`${id}-email`}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px]"
          >
            Email the new letter to {s.buyer.name}
            <Switch
              id={`${id}-email`}
              checked={email}
              onCheckedChange={setEmail}
              disabled={reissue.pending}
            />
          </label>
          <p role="alert" className="text-[13px] text-destructive empty:hidden">
            {reissue.problem}
          </p>
        </div>
      }
    >
      {reissueBody(s.project.name, Math.max(latest, 1))}
    </ConfirmDialog>
  )
}

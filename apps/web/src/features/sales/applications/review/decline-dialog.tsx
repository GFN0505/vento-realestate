import { useQueryClient } from '@tanstack/react-query'
import {
  APPLICATION_DECLINE_NOTE_MAX,
  APPLICATION_DECLINE_REASON_LABELS,
  APPLICATION_DECLINE_REASONS,
  type ApplicationDeclineReason,
  type ApplicationDetail,
  declineApplicationInput,
} from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { apiErrorMessage, isHandledElsewhere, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Field, FieldDescription, FieldError, FieldLabel, FieldTitle } from '@vento/ui/ui/field'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import { Textarea } from '@vento/ui/ui/textarea'
import { type RefObject, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../../sales-toast'
import { invalidateApplications } from '../applications-queries'
import { declinedToast, REVIEW_COPY } from './review-words'

type Props = {
  open: boolean
  a: ApplicationDetail
  onClose: () => void
  /** Declined: before the dialog closes, so focus can go somewhere that stays. */
  onDeclined?: () => void
  returnFocus?: RefObject<HTMLElement | null>
}

/**
 * **Decline** (Sales edit): why, as one of five reasons, and a note (needed for Other). *Asked us
 * to stop* erases their details at once, so it takes no note. The applicant isn't told.
 */
export function DeclineDialog({ open, a, onClose, onDeclined, returnFocus }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const [reason, setReason] = useState<ApplicationDeclineReason | ''>('')
  const [note, setNote] = useState('')
  const [problems, setProblems] = useState<{ reason?: string; note?: string }>({})
  const [refusal, setRefusal] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const firstRadio = useRef<HTMLButtonElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const erases = reason === 'asked_to_stop'
  const name = a.applicant?.name ?? a.prospect?.name ?? null

  // Closed, it starts afresh: never a reason (above all *Asked us to stop*) left from before.
  function close() {
    setReason('')
    setNote('')
    setProblems({})
    setRefusal(null)
    onClose()
  }

  async function confirm() {
    if (pending) return
    setRefusal(null)
    const parsed = declineApplicationInput.safeParse({
      id: a.id,
      expectedVersion: a.version,
      reason: reason || undefined,
      note: erases ? undefined : note,
    })
    if (!parsed.success) {
      const issues = parsed.error.issues
      const next = {
        reason: issues.find((i) => i.path[0] === 'reason')?.message,
        note: issues.find((i) => i.path[0] === 'note')?.message,
      }
      setProblems(next)
      return (next.reason ? firstRadio : noteRef).current?.focus()
    }
    setProblems({})
    if (!connection.isOnline()) return setRefusal(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      await client.sales.applications.decline(parsed.data)
      toast.success(declinedToast(a.number), SALES_TOAST)
      onDeclined?.()
      // Closed first, so the page reads the declined application once the dialog has gone.
      close()
      invalidateApplications(queryClient)
    } catch (error) {
      if (!isHandledElsewhere(error)) setRefusal(apiErrorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && close()}
      title={REVIEW_COPY.declineTitle}
      confirmLabel={erases ? REVIEW_COPY.declineErase : REVIEW_COPY.declineConfirm}
      destructive
      pending={pending}
      returnFocus={returnFocus}
      initialFocus={firstRadio}
      onConfirm={() => void confirm()}
      extra={
        <div className="flex flex-col gap-4">
          <Field data-invalid={!!problems.reason}>
            <FieldTitle id={`${id}-reason`}>Reason</FieldTitle>
            <RadioGroup
              aria-labelledby={`${id}-reason`}
              aria-invalid={!!problems.reason}
              aria-describedby={problems.reason ? `${id}-reason-error` : undefined}
              value={reason}
              onValueChange={(v) => {
                setReason(v as ApplicationDeclineReason)
                setProblems({})
                setRefusal(null)
              }}
              className="gap-0"
            >
              {APPLICATION_DECLINE_REASONS.map((r, i) => (
                <label
                  key={r}
                  htmlFor={`${id}-${r}`}
                  className="flex min-h-11 cursor-pointer items-center gap-3 text-[13px] md:min-h-9"
                >
                  <RadioGroupItem
                    id={`${id}-${r}`}
                    value={r}
                    ref={i === 0 ? firstRadio : undefined}
                  />
                  {APPLICATION_DECLINE_REASON_LABELS[r]}
                </label>
              ))}
            </RadioGroup>
            <FieldError id={`${id}-reason-error`}>{problems.reason}</FieldError>
          </Field>
          {erases ? (
            <p className="rounded-lg border border-status-amber-border bg-status-amber-bg/50 p-3 text-[13px]">
              {REVIEW_COPY.askedToStop}
            </p>
          ) : (
            <Field data-invalid={!!problems.note}>
              <FieldLabel htmlFor={`${id}-note`}>
                {reason === 'other' ? REVIEW_COPY.declineNote : REVIEW_COPY.declineNoteOptional}
              </FieldLabel>
              <Textarea
                id={`${id}-note`}
                ref={noteRef}
                rows={2}
                maxLength={APPLICATION_DECLINE_NOTE_MAX}
                value={note}
                aria-invalid={!!problems.note}
                aria-describedby={`${id}-note-hint`}
                onChange={(e) => {
                  setNote(e.target.value)
                  setProblems((p) => ({ ...p, note: undefined }))
                }}
              />
              {problems.note ? (
                <FieldError id={`${id}-note-hint`}>{problems.note}</FieldError>
              ) : (
                <FieldDescription id={`${id}-note-hint`}>
                  {REVIEW_COPY.declineNoteHint}
                </FieldDescription>
              )}
            </Field>
          )}
          {refusal && (
            <p role="alert" className="text-[13px] text-destructive">
              {refusal}
            </p>
          )}
        </div>
      }
    >
      {erases
        ? name
          ? `${name} isn't told.`
          : REVIEW_COPY.notToldErase
        : name
          ? `${name} isn't told. You can send them a new form later.`
          : REVIEW_COPY.notTold}
    </ConfirmDialog>
  )
}

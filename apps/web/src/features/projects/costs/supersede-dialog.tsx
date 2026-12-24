import { useQueryClient } from '@tanstack/react-query'
import { type BudgetView, SUPERSEDE_REASON_MAX, supersedeBudgetInput } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { cn } from '@vento/ui/lib/utils'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { CHANGE_COPY, staleTotal, supersedeBody, supersedeTitle } from './budget-change-words'
import { budgetQuery, invalidateCosts } from './costs-queries'
import {
  figuresOf,
  type ShownFigures,
  SupersedeFigures,
  sameFigures,
  sameMoney,
} from './supersede-figures'

type Props = {
  projectId: string
  view: BudgetView
  open: boolean
  onClose: () => void
}

/** The reason as the shared schema reads it: null when fine, else what to fix. */
function reasonProblem(reason: string): string | null {
  const parsed = supersedeBudgetInput.shape.reason.safeParse(reason)
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Say why')
}

/**
 * Supersede original budget (owners only, decision 0038): the BoQ as it is now becomes the
 * original budget, with a reason; the current one stays in the history. The figures are the
 * ones shown, the total and each phase's split (`expectedPhases`): if the BoQ moved while the
 * dialog was open (`stale`), the dialog shows the new figures, marks the phases that moved and
 * keeps the reason, so the owner confirms what they see. When every phase already equals its
 * original (`nothing_to_supersede`), it closes saying so, and the tab drops the action.
 * `?supersede=1`.
 */
export function SupersedeDialog({ projectId, view, open, onClose }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const field = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  // The figures as the owner saw them when they opened the dialog (or last caught up), and
  // what they were before the last catch-up.
  const [shown, setShown] = useState<ShownFigures>(() => figuresOf(view))
  const [before, setBefore] = useState<ShownFigures | null>(null)
  const [staleNote, setStaleNote] = useState(false)
  const fieldProblem = checked ? reasonProblem(reason) : null
  const next = (view.baselines[0]?.version ?? 0) + 1

  function close() {
    setReason('')
    setChecked(false)
    setProblem(null)
    setBefore(null)
    onClose()
  }

  /** The figures now, so the owner confirms what they see; the reason stays. */
  async function catchUp(): Promise<string> {
    try {
      const latest = await client.projects.budget.get({ projectId })
      queryClient.setQueryData(budgetQuery(projectId).queryKey, latest)
      const next = figuresOf(latest)
      setBefore(sameFigures(shown, next) ? null : shown)
      setShown(next)
      // Only the split moved: say so, not "It's now" the same figure.
      return staleTotal(next.total, !sameMoney(shown.total, next.total))
    } catch {
      return "The BoQ changed while this was open, and the new figures couldn't load. Check your connection and try again."
    }
  }

  /**
   * Every phase already equals its original: nothing to confirm, so the dialog closes with the
   * server's words, and the tab catches up and drops the action.
   */
  function nothingToDo(error: unknown) {
    toast.info(apiErrorMessage(error))
    close()
    void queryClient.invalidateQueries({ queryKey: budgetQuery(projectId).queryKey })
  }

  async function confirm() {
    setChecked(true)
    setProblem(null)
    setStaleNote(false)
    if (reasonProblem(reason)) return field.current?.focus()
    if (!connection.isOnline()) return setProblem(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      const fresh = await client.projects.budget.supersede({
        projectId,
        expectedTotal: shown.total,
        expectedPhases: shown.phases.map((p) => ({ phaseId: p.phaseId, budget: p.budget })),
        reason: reason.trim(),
      })
      queryClient.setQueryData(budgetQuery(projectId).queryKey, fresh)
      invalidateCosts(queryClient, projectId)
      toast.success(CHANGE_COPY.superseded)
      close()
    } catch (error) {
      const reason = errorReason(error)
      if (reason === 'nothing_to_supersede') nothingToDo(error)
      else {
        setStaleNote(reason === 'stale')
        setProblem(reason === 'stale' ? await catchUp() : apiErrorMessage(error))
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <ConfirmDialog
        open={open && !discarding}
        onOpenChange={(o) => {
          if (o) return
          // A reason typed isn't thrown away without asking.
          if (reason.trim()) setDiscarding(true)
          else close()
        }}
        title={supersedeTitle(shown.total)}
        confirmLabel={CHANGE_COPY.supersede}
        pending={pending}
        initialFocus={field}
        onConfirm={() => void confirm()}
        extra={
          <>
            <SupersedeFigures figures={shown} before={before} />
            <Field data-invalid={!!fieldProblem}>
              <FieldLabel htmlFor={`${id}-reason`}>{CHANGE_COPY.reasonLabel}</FieldLabel>
              <Textarea
                ref={field}
                id={`${id}-reason`}
                name="reason"
                rows={3}
                maxLength={SUPERSEDE_REASON_MAX}
                value={reason}
                placeholder={CHANGE_COPY.reasonPlaceholder}
                aria-invalid={!!fieldProblem}
                aria-describedby={`${id}-count${fieldProblem ? ` ${id}-problem` : ''}`}
                onChange={(e) => setReason(e.target.value)}
                onBlur={() => reason.trim() && setChecked(true)}
              />
              <FieldDescription id={`${id}-count`} className="flex justify-between gap-3">
                <span>{CHANGE_COPY.reasonHelp}</span>
                <span className="tabular-nums">
                  {reason.length}/{SUPERSEDE_REASON_MAX}
                </span>
              </FieldDescription>
              {/* Space kept for the error, so the dialog doesn't jump when it shows. */}
              <div className="min-h-5">
                <FieldError id={`${id}-problem`}>{fieldProblem}</FieldError>
              </div>
            </Field>
            <p
              role="alert"
              className={cn(
                'text-sm empty:hidden',
                // The BoQ moving meanwhile isn't a failure: an amber note to check the figures.
                staleNote
                  ? 'rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-2.5 text-status-amber-fg'
                  : 'text-destructive',
              )}
            >
              {problem ?? ''}
            </p>
          </>
        }
      >
        {supersedeBody(next, view.totals.originalBudget)} {CHANGE_COPY.supersedeKept}
      </ConfirmDialog>
      <ConfirmDialog
        open={discarding}
        onOpenChange={(o) => !o && setDiscarding(false)}
        title="Discard your reason?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => {
          setDiscarding(false)
          close()
        }}
      >
        The original budget hasn't changed. What you typed isn't kept.
      </ConfirmDialog>
    </>
  )
}

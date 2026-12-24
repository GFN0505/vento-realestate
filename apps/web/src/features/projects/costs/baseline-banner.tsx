import { useQueryClient } from '@tanstack/react-query'
import { BASELINE_STATUSES, type BudgetView, type ProjectDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { InfoIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { budgetQuery, invalidateCosts } from './costs-queries'
import { COSTS_COPY, hasBudget, keepTitle } from './costs-words'

/** In construction or later, no original budget yet, and a BoQ to keep (question 7). */
export function needsBaseline(project: ProjectDetail, view: BudgetView): boolean {
  return (
    project.readOnly === null &&
    (BASELINE_STATUSES as readonly string[]).includes(project.status) &&
    view.baselinedAt === null &&
    hasBudget(view.totals.budget)
  )
}

/**
 * "This project started construction before it had a BoQ…" with **Keep as original budget**
 * for owners and admins (decision 0035; `canBaseline`); everyone else is told who can. The
 * confirm states the figure, which the server checks is still the total (`stale` if not).
 */
export function BaselineBanner({ project, view }: { project: ProjectDetail; view: BudgetView }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  const total = view.totals.budget

  async function keep() {
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR)
      return
    }
    setPending(true)
    try {
      const next = await client.projects.budget.baseline({
        projectId: project.id,
        expectedTotal: total,
      })
      queryClient.setQueryData(budgetQuery(project.id).queryKey, next)
      toast.success(COSTS_COPY.baselineKept)
      setAsking(false)
    } catch (error) {
      toastApiError(error)
      setAsking(false)
    } finally {
      setPending(false)
      invalidateCosts(queryClient, project.id)
    }
  }

  return (
    <div
      role="note"
      className="flex flex-col gap-3 rounded-lg border border-status-blue-border bg-status-blue-bg px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex gap-2.5">
        <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-blue-fg" />
        <span>
          {COSTS_COPY.baselineBanner}
          {!view.canBaseline && (
            <span className="text-muted-foreground"> {COSTS_COPY.baselineAsk}</span>
          )}
        </span>
      </p>
      {view.canBaseline && (
        <Button onClick={() => setAsking(true)} className="shrink-0 max-md:h-11">
          {COSTS_COPY.keepBaseline}
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={keepTitle(total)}
        confirmLabel={COSTS_COPY.keepBaseline}
        pending={pending}
        onConfirm={() => void keep()}
      >
        It can't be changed later. Changes to the BoQ after this show as "Revised from" this figure.
      </ConfirmDialog>
    </div>
  )
}

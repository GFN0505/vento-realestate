import { useQuery } from '@tanstack/react-query'
import { EmptyState } from '@vento/ui/components/empty-state'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { WalletIcon } from 'lucide-react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { Fact } from '../detail/project-facts'
import { BaselineBanner, needsBaseline } from './baseline-banner'
import { BaselineHistory, showsBaselineHistory } from './baseline-history'
import { CostsError, ImportBoqLink } from './boq-states'
import { BudgetBars } from './budget-bars'
import { budgetFacts } from './budget-values'
import { budgetQuery } from './costs-queries'
import { CostsSkeleton } from './costs-skeleton'
import type { CostsTabProps } from './costs-tabs-lazy'
import { COSTS_COPY, hasBudget, revisedFrom, spentLine } from './costs-words'
import { isPositive } from './money-words'
import { SupersedeDialog } from './supersede-dialog'

/**
 * Budget vs actual (board ProjectDetail, budget bars; plan §9): Budget · Committed · Actual ·
 * Remaining, then each phase's bar. Committed and actual are ₦0 until purchasing (slice 4), and
 * the tab says so plainly (question 1). Below, the original budget's versions and the owner's
 * Supersede original budget (decision 0038).
 */
export function BudgetTab({ project, search, address, canAdd }: CostsTabProps) {
  const imports = useEffectiveAccess().features.has('platform.import')
  const importTo = imports && canAdd ? project.id : null
  const query = useQuery(budgetQuery(project.id))
  const view = query.data
  if (query.isError && !view) {
    return (
      <CostsError
        message={COSTS_COPY.budgetLoadError}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
  }
  if (!view) return <CostsSkeleton tab="budget" />
  const t = view.totals
  if (!hasBudget(t.budget)) {
    return (
      <EmptyState
        icon={WalletIcon}
        action={
          importTo ? (
            <ImportBoqLink projectId={importTo} />
          ) : (
            <Button variant="outline" onClick={() => address.tab('boq')} className="max-md:h-11">
              {COSTS_COPY.goToBoq}
            </Button>
          )
        }
      >
        {importTo ? COSTS_COPY.budgetEmpty : COSTS_COPY.budgetEmptyByHand}
      </EmptyState>
    )
  }
  const revised = revisedFrom(t.budget, t.originalBudget)
  const card = showsBaselineHistory(view)
  return (
    <section aria-label="Budget vs actual" className="flex flex-col gap-4">
      {needsBaseline(project, view) && <BaselineBanner project={project} view={view} />}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {budgetFacts(t).map((f) => (
          <Fact key={f.label} {...f} />
        ))}
      </dl>
      {/* Spec UI copy (Budget): the spend line stays above the bars. */}
      <p className="text-sm tabular-nums">{spentLine(t)}</p>
      <BudgetBars
        view={view}
        caption={
          view.costsFrom === 'none'
            ? COSTS_COPY.costsFromNone
            : isPositive(t.spent)
              ? null
              : COSTS_COPY.noSpendYet
        }
      />
      {(revised || (view.baselinedAt && !card)) && (
        <p className="text-muted-foreground text-sm tabular-nums">
          {[
            revised,
            // The Original budget card says who kept it and when; this line doesn't repeat it.
            !card &&
              view.baselinedAt &&
              `Original budget kept ${formatDate(view.baselinedAt)}${view.baselinedBy ? ` by ${view.baselinedBy.name}` : ''}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <BaselineHistory view={view} onSupersede={address.openSupersede} />
      {search.supersede && view.canSupersede && (
        <SupersedeDialog projectId={project.id} view={view} open onClose={address.closeSupersede} />
      )}
    </section>
  )
}

import { createFileRoute } from '@tanstack/react-router'
import { loadConsoleData } from '@/features/load'
import { PlanPage } from '@/features/plans/plan-page'
import { planQuery } from '@/features/plans/queries'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { isPlanKey, validatePlanSearch } from './-search'

export const Route = createFileRoute('/_console/plans/$planKey')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validatePlanSearch,
  loader: ({ context: { queryClient }, params }) =>
    isPlanKey(params.planKey) && loadConsoleData(queryClient, [planQuery(params.planKey)]),
  component: PlanPage,
  errorComponent: ConsolePageError,
})

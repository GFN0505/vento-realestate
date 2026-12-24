import { createFileRoute } from '@tanstack/react-router'
import { loadConsoleData } from '@/features/load'
import { PlansPage } from '@/features/plans/plans-page'
import { plansQuery } from '@/features/plans/queries'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { validatePlansSearch } from './-search'

export const Route = createFileRoute('/_console/plans/')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validatePlansSearch,
  loader: ({ context: { queryClient } }) => loadConsoleData(queryClient, [plansQuery()]),
  component: PlansPage,
  errorComponent: ConsolePageError,
})

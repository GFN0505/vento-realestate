import { createFileRoute } from '@tanstack/react-router'
import { DashboardPage } from '@/features/dashboard/dashboard-page'
import { dashboardQuery } from '@/features/dashboard/queries'
import { loadConsoleData } from '@/features/load'
import { ConsolePageError } from '@/features/shell/console-route-error'

/** The console's home (1b): the Dashboard. Organizations has its own page, /organizations. */
export const Route = createFileRoute('/_console/')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  loader: ({ context: { queryClient } }) => loadConsoleData(queryClient, [dashboardQuery()]),
  component: DashboardPage,
  errorComponent: ConsolePageError,
})

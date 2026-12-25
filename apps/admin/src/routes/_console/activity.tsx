import { createFileRoute } from '@tanstack/react-router'
import { ActivityPage } from '@/features/activity/activity-page'
import { activityPeopleQuery, activityQuery } from '@/features/activity/queries'
import { loadConsoleData } from '@/features/load'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { validateActivitySearch } from './-search'

export const Route = createFileRoute('/_console/activity')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validateActivitySearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context: { queryClient }, deps }) =>
    loadConsoleData(queryClient, [activityQuery(deps), activityPeopleQuery()]),
  component: ActivityPage,
  errorComponent: ConsolePageError,
})

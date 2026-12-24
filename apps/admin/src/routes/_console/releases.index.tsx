import { createFileRoute } from '@tanstack/react-router'
import { loadConsoleData } from '@/features/load'
import { releasesQuery } from '@/features/releases/queries'
import { ReleasesPage } from '@/features/releases/releases-page'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { validateReleasesSearch } from './-search'

export const Route = createFileRoute('/_console/releases/')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validateReleasesSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context: { queryClient }, deps }) =>
    loadConsoleData(queryClient, [releasesQuery(deps.filter)]),
  component: ReleasesPage,
  errorComponent: ConsolePageError,
})

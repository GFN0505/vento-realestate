import { createFileRoute } from '@tanstack/react-router'
import { isFeatureKey } from '@vento/shared'
import { loadConsoleData } from '@/features/load'
import { releaseQuery } from '@/features/releases/queries'
import { ReleasePage } from '@/features/releases/release-page'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { validateReleaseSearch } from './-search'

export const Route = createFileRoute('/_console/releases/$key')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validateReleaseSearch,
  // A key the code doesn't know is the page's 404; nothing is requested for it.
  loader: ({ context: { queryClient }, params: { key } }) =>
    isFeatureKey(key) ? loadConsoleData(queryClient, [releaseQuery(key)]) : undefined,
  component: ReleasePage,
  errorComponent: ConsolePageError,
})

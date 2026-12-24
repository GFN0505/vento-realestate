import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { ApplicationsRoute } from '@/features/sales/applications/applications-door'
import {
  prefetchApplication,
  prefetchApplications,
} from '@/features/sales/applications/applications-queries'
import type { ApplicationsSearch } from '@/features/sales/applications/applications-search'
import { featureGuard } from '@/features/shell/module-route'

const guard = featureGuard('sales.applications')

// Sales → Buyers → Applications (slice 4 plan §8): the list at `/sales/applications`, with the
// Send application form sheet (`?sheet=send&unit=…`) opened from Buyers, a unit's ⋯ or ⌘K, and
// the review at `/sales/applications/<id>` (`?sheet=decline|reserve`). One route
// with an optional id (each route adds to Home's first load). Behind `sales.applications`: a 404
// without it. Follows the top bar's company and project.
export const Route = createFileRoute('/_app/_shell/sales/applications/{-$applicationId}')({
  staticData: { projectFilter: true },
  beforeLoad: guard,
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the pages' own chunk (applications-search.ts), so the
  // parser stays out of Home's first load. Unknown values are ignored there.
  validateSearch: (search: Record<string, unknown>) => search as ApplicationsSearch,
  // The sheet isn't a dep: opening Send never refetches the list.
  loaderDeps: ({ search: { sheet: _, unit: __, type: ___, plan: ____, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, params: { applicationId }, deps }) => {
    if (applicationId === undefined) return prefetchApplications(queryClient, deps)
    if (!isUuid(applicationId)) throw notFound()
    prefetchApplication(queryClient, applicationId)
  },
  component: ApplicationsRoute,
})

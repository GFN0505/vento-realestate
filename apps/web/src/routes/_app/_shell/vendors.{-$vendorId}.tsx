import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { moduleGuard } from '@/features/shell/module-route'
import { VendorsRoute } from '@/features/vendors/vendors-pages'
import { prefetchVendors, vendorQuery } from '@/features/vendors/vendors-queries'
import { validateVendorsSearch } from '@/features/vendors/vendors-search'

// Vendors and contractors (Projects slice 4), behind `projects.procurement` (a 404 without it):
// the list at `/vendors` and a vendor's page at `/vendors/<id>`. One route with an optional id
// rather than two: each route adds its preload list to Home's first load, and Home's budget
// has room for one (plan §8). Organization-wide: no company switcher or project filter.
export const Route = createFileRoute('/_app/_shell/vendors/{-$vendorId}')({
  staticData: { module: 'projects', orgWide: true },
  beforeLoad: moduleGuard('vendors'),
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateVendorsSearch,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place. Sheets aren't
  // read, so opening one never refetches anything.
  loader: ({ context: { queryClient }, params: { vendorId }, location }) => {
    if (vendorId === undefined) return prefetchVendors(queryClient, location.search)
    if (!isUuid(vendorId)) throw notFound()
    void queryClient.prefetchQuery(vendorQuery(vendorId))
  },
  component: VendorsRoute,
})

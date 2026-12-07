import { createFileRoute } from '@tanstack/react-router'
import { PosListRoute } from '@/features/procurement/pos-list-door'
import { validatePosListSearch } from '@/features/procurement/pos-list-search'
import { prefetchPosList } from '@/features/procurement/procurement-queries'
import { moduleGuard } from '@/features/shell/module-route'

// Purchase orders across the viewer's projects (owner, 7 Dec 2026), behind `projects.procurement`
// (a 404 without it). Follows the top bar's company and project; a PO's page and the new-PO form
// are the sibling `purchase-orders.$poId` route.
export const Route = createFileRoute('/_app/_shell/purchase-orders/')({
  staticData: { module: 'projects', projectFilter: true },
  beforeLoad: moduleGuard('purchase-orders'),
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validatePosListSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchPosList(queryClient, deps),
  component: PosListRoute,
})

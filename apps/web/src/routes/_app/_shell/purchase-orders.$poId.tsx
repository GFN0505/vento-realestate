import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { PoRoute } from '@/features/procurement/po-pages'
import { validatePoSearch } from '@/features/procurement/po-search'
import { poQuery } from '@/features/procurement/procurement-queries'
import { moduleGuard } from '@/features/shell/module-route'

// Purchase orders (Projects slice 4), behind `projects.procurement` (a 404 without it, through
// the Purchase orders entry's guard): `/purchase-orders/new` drafts one, `/purchase-orders/<id>`
// is a PO's page. One route rather than two: each route adds to Home's first load (plan §8, trim
// 1, taken up front; the addresses are the plan's). The project is the shell's `?project=`. The
// list at `/purchase-orders` is the sibling index route.
export const Route = createFileRoute('/_app/_shell/purchase-orders/$poId')({
  staticData: { module: 'projects', projectFilter: true },
  beforeLoad: moduleGuard('purchase-orders'),
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validatePoSearch,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, params: { poId } }) => {
    if (poId === 'new') return
    if (!isUuid(poId)) throw notFound()
    void queryClient.prefetchQuery(poQuery(poId))
  },
  component: PoRoute,
})

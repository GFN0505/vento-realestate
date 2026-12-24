import { createFileRoute } from '@tanstack/react-router'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PriceListsRoute } from '@/features/sales/prices/price-lists-door'
import { validatePriceListsSearch } from '@/features/sales/prices/price-lists-search'
import { priceOverviewQuery, salesHomeQuery } from '@/features/sales/units/units-queries'

// Sales → Price lists (slice 1): one project's lists side by side. Follows the top bar's project.
export const Route = createFileRoute('/_app/_shell/sales/price-lists')({
  staticData: { projectFilter: true },
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validatePriceListsSearch,
  loaderDeps: ({ search: { entity, project } }) => ({ entity, project }),
  loader: ({ context: { queryClient }, deps }) => {
    const projectId = uuidParam(deps.project)
    if (projectId) void queryClient.prefetchQuery(priceOverviewQuery(projectId))
    else void queryClient.prefetchQuery(salesHomeQuery(uuidParam(deps.entity)))
  },
  component: PriceListsRoute,
})

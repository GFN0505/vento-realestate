import { createFileRoute } from '@tanstack/react-router'
import { RatesPage } from '@/features/material-rates/rates-page'
import { materialsListQuery, ratesListInput } from '@/features/material-rates/rates-queries'
import { validateRatesSearch } from '@/features/material-rates/rates-search'
import { moduleGuard } from '@/features/shell/module-route'

// Material rates (Projects slice 3): organization-wide dated prices, behind `projects.costs`
// (a 404 without it). Neither the company switcher nor the project filter: the library is the
// organization's, and figures from projects already come only from the viewer's own.
export const Route = createFileRoute('/_app/_shell/material-rates')({
  staticData: { module: 'projects', orgWide: true },
  beforeLoad: moduleGuard('rates'),
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateRatesSearch,
  // Sheets aren't deps: opening a material never refetches the list.
  loaderDeps: ({ search: { material: _, sheet: __, ...deps } }) => deps,
  loader: ({ context: { queryClient }, deps }) => {
    // Not awaited: the skeleton shows at once; a failure shows Try again in place.
    void queryClient.prefetchQuery(materialsListQuery(ratesListInput(deps)))
  },
  component: RatesPage,
})

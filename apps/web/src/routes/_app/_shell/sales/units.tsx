import { createFileRoute } from '@tanstack/react-router'
import { UnitsRoute } from '@/features/sales/units/units-door'
import { prefetchUnits } from '@/features/sales/units/units-queries'
import { validateUnitsSearch } from '@/features/sales/units/units-search'

// Sales → Units (slice 1): one project's grid, or the list across the viewer's projects. Follows
// the top bar's company and project.
export const Route = createFileRoute('/_app/_shell/sales/units')({
  staticData: { projectFilter: true },
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateUnitsSearch,
  // Sheets aren't deps: opening one never refetches the page.
  loaderDeps: ({ search: { unit: _, sheet: __, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps, location }) =>
    prefetchUnits(queryClient, { ...deps, unit: (location.search as { unit?: string }).unit }),
  component: UnitsRoute,
})

import { createFileRoute } from '@tanstack/react-router'
import { UnitsRoute } from '@/features/sales/units/units-door'
import { prefetchUnits } from '@/features/sales/units/units-queries'
import type { UnitsSearch } from '@/features/sales/units/units-search'
import { validateUnitsSearch } from '@/features/sales/units/units-search'

// Sales → Units (slice 1): one project's grid, or the list across the viewer's projects. Follows
// the top bar's company and project.
export const Route = createFileRoute('/_app/_shell/sales/units')({
  staticData: { projectFilter: true },
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's chunk and the loader (units-search.ts), so the
  // parser stays out of Home's first load (PR 6: budget headroom). Unknown values are ignored.
  validateSearch: (search: Record<string, unknown>) => search as UnitsSearch,
  // Sheets aren't deps: opening one never refetches the page.
  loaderDeps: ({ search: { unit: _, sheet: __, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps, location }) => {
    const raw = location.search as Record<string, unknown> & { entity?: string; project?: string }
    prefetchUnits(queryClient, {
      ...validateUnitsSearch({ ...deps, unit: raw.unit }),
      entity: raw.entity,
      project: raw.project,
    })
  },
  component: UnitsRoute,
})

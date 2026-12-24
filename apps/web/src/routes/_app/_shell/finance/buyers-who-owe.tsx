import { createFileRoute } from '@tanstack/react-router'
import { OwedRoute } from '@/features/finance/owed/owed-door'
import { prefetchOwed } from '@/features/finance/owed/owed-queries'
import type { OwedSearch } from '@/features/finance/owed/owed-search'

// Finance → Buyers who owe (Finance slice 1 plan §6): active sales with something overdue or due
// in the next 7 days, behind the Overview's *Owed to you*, with Send reminder
// (`?sheet=remind&sale=…`). Follows the top bar's company and project.
export const Route = createFileRoute('/_app/_shell/finance/buyers-who-owe')({
  staticData: { projectFilter: true },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (owed-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as OwedSearch,
  // The sheet isn't a dep: opening it never refetches the list.
  loaderDeps: ({ search: { sheet: _, sale: __, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchOwed(queryClient, deps),
  component: OwedRoute,
})

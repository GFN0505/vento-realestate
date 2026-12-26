import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { JournalsRoute } from '@/features/finance/accounting/journals/journals-door'
import { prefetchJournals } from '@/features/finance/accounting/journals/journals-queries'
import type { JournalsSearch } from '@/features/finance/accounting/journals/journals-search'

// Finance → Accounting → Journals (Finance slice 4 plan §7): the list at
// `/finance/accounting/journals` and an entry at `…/journals/<id>`, one route with an optional id
// (each route adds to Home's first load). `?from=&to=&source=&q=&sort=&page=`. Per company: the
// top bar's, or Pick a company.
export const Route = createFileRoute('/_app/_shell/finance/accounting/journals/{-$entryId}')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the pages' own chunk (journals-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as JournalsSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, params: { entryId }, deps, preload }) => {
    if (entryId !== undefined && !isUuid(entryId)) throw notFound()
    prefetchJournals(queryClient, entryId, deps, preload)
  },
  component: JournalsRoute,
})

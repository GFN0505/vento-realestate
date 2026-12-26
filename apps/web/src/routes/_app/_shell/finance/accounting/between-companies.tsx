import { createFileRoute, notFound } from '@tanstack/react-router'
import { BetweenRoute } from '@/features/finance/accounting/between/between-door'
import { prefetchBetween } from '@/features/finance/accounting/between/between-queries'
import type { BetweenSearch } from '@/features/finance/accounting/between/between-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Accounting → Between companies (Finance slice 5 plan §7): what each company's books
// say it's owed by, or owes, each other company, as at a day. `?asAt=`; the top bar's company
// narrows the pairs to its own. Without `finance.intercompany` it doesn't exist.
export const Route = createFileRoute('/_app/_shell/finance/accounting/between-companies')({
  beforeLoad: ({ context }) => {
    if (!effectiveAccessFrom(context.queryClient)?.features.has('finance.intercompany')) {
      throw notFound()
    }
  },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (between-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as BetweenSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchBetween(queryClient, deps),
  component: BetweenRoute,
})

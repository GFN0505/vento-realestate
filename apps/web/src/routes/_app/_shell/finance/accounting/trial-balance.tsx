import { createFileRoute } from '@tanstack/react-router'
import { TbRoute } from '@/features/finance/accounting/trial-balance/tb-door'
import { prefetchTb } from '@/features/finance/accounting/trial-balance/tb-queries'
import type { TbSearch } from '@/features/finance/accounting/trial-balance/tb-search'

// Finance → Accounting → Trial balance (Finance slice 4 plan §7): one company's accounts as at a
// day, the year rolled on read. `?asAt=&period=month&show=all`. Per company: the top bar's, or
// Pick a company.
export const Route = createFileRoute('/_app/_shell/finance/accounting/trial-balance')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (tb-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as TbSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchTb(queryClient, deps),
  component: TbRoute,
})

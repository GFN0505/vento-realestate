import { createFileRoute } from '@tanstack/react-router'
import { BuyersRoute } from '@/features/sales/buyers/buyers-door'
import { prefetchBuyers } from '@/features/sales/buyers/buyers-queries'
import type { BuyersSearch } from '@/features/sales/buyers/buyers-search'

// Sales → Buyers (slice 2): every buyer, with their segment and KYC status for those who handle
// KYC. Organization-wide like contacts (decision 0036): no company switcher.
export const Route = createFileRoute('/_app/_shell/sales/buyers')({
  staticData: { orgWide: true },
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (buyers-search.ts), so the parser
  // stays out of Home's first load (Sales slice 2 plan §8 budget). Unknown values are ignored there.
  validateSearch: (search: Record<string, unknown>) => search as BuyersSearch,
  // The sheet isn't a dep: opening Add buyer never refetches the list.
  loaderDeps: ({ search: { sheet: _, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchBuyers(queryClient, deps),
  component: BuyersRoute,
})

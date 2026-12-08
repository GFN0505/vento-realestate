import { createFileRoute } from '@tanstack/react-router'
import { BuyersRoute } from '@/features/sales/buyers/buyers-door'
import { prefetchBuyers } from '@/features/sales/buyers/buyers-queries'
import { validateBuyersSearch } from '@/features/sales/buyers/buyers-search'

// Sales → Buyers (slice 2): every buyer, with their segment and KYC status for those who handle
// KYC. Organization-wide like contacts (decision 0036): no company switcher.
export const Route = createFileRoute('/_app/_shell/sales/buyers')({
  staticData: { orgWide: true },
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateBuyersSearch,
  // The sheet isn't a dep: opening Add buyer never refetches the list.
  loaderDeps: ({ search: { sheet: _, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchBuyers(queryClient, deps),
  component: BuyersRoute,
})

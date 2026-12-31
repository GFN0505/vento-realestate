import { createFileRoute, notFound } from '@tanstack/react-router'
import { UnmatchedRoute } from '@/features/finance/unmatched/unmatched-door'
import { prefetchUnmatched } from '@/features/finance/unmatched/unmatched-queries'
import type { UnmatchedSearch } from '@/features/finance/unmatched/unmatched-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Receipts → Unmatched money in (Finance slice 12 plan §7): Paystack money that
// couldn't be placed for certain, matched to a sale from here (slice 13). Without
// `finance.paystack` it doesn't exist (404); it is company money, so a member limited to projects
// has none either. Follows the top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/unmatched')({
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access?.features.has('finance.paystack') || access.projectLimited) throw notFound()
  },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (unmatched-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as UnmatchedSearch,
  // The open payment and its picked sale aren't deps: opening one never refetches the list.
  loaderDeps: ({ search: { item: _, sale: __, ...deps } }) => deps,
  loader: ({ context: { queryClient }, deps }) => prefetchUnmatched(queryClient, deps),
  component: UnmatchedRoute,
})

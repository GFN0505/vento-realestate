import { createFileRoute, notFound } from '@tanstack/react-router'
import { TransfersRoute } from '@/features/finance/transfers/transfers-door'
import { prefetchTransfers } from '@/features/finance/transfers/transfers-queries'
import type { TransfersSearch } from '@/features/finance/transfers/transfers-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Transfers to check (three ways to get paid B4, plan §4 "Telling Finance"): buyers'
// "I've sent it" from the payment page, the route the Finance email links to. Without
// `finance.payment_page` it doesn't exist (404); it is company money, so a member limited to
// projects has none either. Follows the top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/transfers-to-check')({
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access || access.projectLimited || !access.features.has('finance.payment_page'))
      throw notFound()
  },
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (transfers-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as TransfersSearch,
  // Record receipt and Not in the bank (`sheet`) aren't deps: moving between them and the notice
  // runs no loader. The notice (`item`) is, so the email's link starts its read beside the list's;
  // the list itself is cached, so opening a notice doesn't fetch it again.
  loaderDeps: ({ search: { sheet: _, ...deps } }) => deps,
  loader: ({ context: { queryClient }, deps }) => prefetchTransfers(queryClient, deps),
  component: TransfersRoute,
})

import { createFileRoute, notFound } from '@tanstack/react-router'
import { CloseRoute } from '@/features/finance/accounting/close/close-door'
import { prefetchClose } from '@/features/finance/accounting/close/close-queries'
import type { CloseSearch } from '@/features/finance/accounting/close/close-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Accounting → Month locking (Finance slice 6 plan §7): lock a company's finished
// months after a worked-out checklist; reopen one by approval. `?through=&sheet=lock|reopen`; per
// company (the top bar's, or Pick a company). Without `finance.close` it doesn't exist.
export const Route = createFileRoute('/_app/_shell/finance/accounting/month-locking')({
  beforeLoad: ({ context }) => {
    if (!effectiveAccessFrom(context.queryClient)?.features.has('finance.close')) {
      throw notFound()
    }
  },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (close-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as CloseSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchClose(queryClient, deps),
  component: CloseRoute,
})

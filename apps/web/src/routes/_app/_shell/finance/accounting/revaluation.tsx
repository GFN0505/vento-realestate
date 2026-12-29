import { createFileRoute } from '@tanstack/react-router'
import { RevaluationRoute } from '@/features/finance/accounting/revaluation/revaluation-door'
import { prefetchRevaluation } from '@/features/finance/accounting/revaluation/revaluation-queries'
import type { RevaluationSearch } from '@/features/finance/accounting/revaluation/revaluation-search'

// Finance → Accounting → Revaluation (Finance slice 7 plan §7; decision 0078): one company's
// foreign balances at a month-end's closing rates, posted as one entry. Reached from FX rates'
// Revalue card, Month locking's checklist and ⌘K, not the section list.
// `?entity=&on=&gbp=&usd=&eur=&sheet=post|add|run&currency=&run=`.
export const Route = createFileRoute('/_app/_shell/finance/accounting/revaluation')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (revaluation-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as RevaluationSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchRevaluation(queryClient, deps),
  component: RevaluationRoute,
})

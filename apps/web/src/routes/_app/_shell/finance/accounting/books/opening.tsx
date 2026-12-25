import { createFileRoute } from '@tanstack/react-router'
import { OpeningRoute } from '@/features/finance/accounting/books/opening/opening-door'
import { prefetchOpening } from '@/features/finance/accounting/books/opening/opening-prefetch'
import type { OpeningSearch } from '@/features/finance/accounting/books/opening/opening-search'

// Finance → Accounting → Books settings → Opening balances (Finance slice 3 plan §8), one company:
// `?entity=` with `?sheet=line&line=<id>`, `?sheet=import` or `?sheet=worked&kind=<kind>`.
export const Route = createFileRoute('/_app/_shell/finance/accounting/books/opening')({
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (opening-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as OpeningSearch,
  // Sheets aren't deps: opening one never refetches the round.
  loaderDeps: ({ search: { entity } }) => ({ entity }),
  loader: ({ context: { queryClient }, deps }) => prefetchOpening(queryClient, deps),
  component: OpeningRoute,
})

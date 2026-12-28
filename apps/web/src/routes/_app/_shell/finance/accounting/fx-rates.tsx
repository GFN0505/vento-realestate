import { createFileRoute } from '@tanstack/react-router'
import { FxRoute } from '@/features/finance/accounting/fx/fx-door'
import { prefetchFx } from '@/features/finance/accounting/fx/fx-queries'
import type { FxSearch } from '@/features/finance/accounting/fx/fx-search'

// Finance → Accounting → FX rates (Finance slice 7 plan §7; decision 0077): the organization's
// rates, typed in, offered on receipts and used to revalue at month-end.
// `?currency=&from=&to=&withdrawn=&page=&sheet=add|correct|withdraw&rate=`. Rates aren't a
// company's, so the list doesn't follow the top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/accounting/fx-rates')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (fx-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as FxSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchFx(queryClient, deps),
  component: FxRoute,
})

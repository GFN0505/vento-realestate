import { createFileRoute } from '@tanstack/react-router'
import { ChartRoute } from '@/features/finance/accounting/chart/chart-door'
import { prefetchChart } from '@/features/finance/accounting/chart/chart-queries'
import type { ChartSearch } from '@/features/finance/accounting/chart/chart-search'

// Finance → Accounting → Chart of accounts (Finance slice 2 plan §7): the group's one chart,
// switched on per company. `?q=&class=&show=&page=` and `?sheet=add-account|rename&account=`.
// Follows the top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/accounting/chart')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (chart-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as ChartSearch,
  // The sheet isn't a dep: opening Add account never refetches the list.
  loaderDeps: ({ search: { sheet: _, account: __, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchChart(queryClient, deps),
  component: ChartRoute,
})

import { createFileRoute } from '@tanstack/react-router'
import { OverdueRoute } from '@/features/sales/overdue/overdue-door'
import { prefetchOverdue } from '@/features/sales/overdue/overdue-queries'
import type { OverdueSearch } from '@/features/sales/overdue/overdue-search'
import { featureGuard } from '@/features/shell/module-route'

const guard = featureGuard('finance')

// Sales → Overdue buyers (slice 7 plan §6): every active sale with something overdue, from
// payments' ageing, with Log call (`?sheet=log-call&sale=…`) and Send reminder (`?sheet=remind`).
// Ageing and reminders are payments' (`finance`): without it the page doesn't exist. Follows the
// top bar's company and project.
export const Route = createFileRoute('/_app/_shell/sales/overdue')({
  staticData: { projectFilter: true },
  beforeLoad: guard,
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (overdue-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as OverdueSearch,
  // Sheets aren't deps: opening one never refetches the list.
  loaderDeps: ({ search: { sheet: _, sale: __, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchOverdue(queryClient, deps),
  component: OverdueRoute,
})

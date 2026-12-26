import { createFileRoute } from '@tanstack/react-router'
import { LedgerRoute } from '@/features/finance/accounting/ledger/ledger-door'
import { prefetchLedger } from '@/features/finance/accounting/ledger/ledger-queries'
import type { LedgerSearch } from '@/features/finance/accounting/ledger/ledger-search'

// Finance → Accounting → Account ledger (Finance slice 4 plan §7): one account's lines in a
// company with running balances. `?account=&from=&to=&page=`, or `?bank=` from Bank accounts.
// Per company: the top bar's, or Pick a company.
export const Route = createFileRoute('/_app/_shell/finance/accounting/ledger')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (ledger-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as LedgerSearch,
  loaderDeps: ({ search }) => search,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchLedger(queryClient, deps),
  component: LedgerRoute,
})

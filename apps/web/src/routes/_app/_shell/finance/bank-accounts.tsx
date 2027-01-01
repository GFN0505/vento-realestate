import { createFileRoute } from '@tanstack/react-router'
import { prefetchAccounts } from '@/features/finance/accounts/accounts-queries'
import type { AccountsSearch } from '@/features/finance/accounts/accounts-search'
import { BankAccountsPage } from '@/features/finance/accounts/bank-accounts-page'

// Finance → Bank accounts (payments slice 2, J-FIN-09 step 3): the accounts buyers pay into, by
// company. Follows the top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/bank-accounts')({
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed; bank-accounts-page.tsx checks it (accounts-search.ts) in its own chunk.
  validateSearch: (search: Record<string, unknown>) => search as AccountsSearch,
  // The sheet isn't a dep: opening Add account never refetches the list.
  loaderDeps: ({ search: { account: _, statements: __, ...deps } }) => deps,
  loader: ({ context: { queryClient }, deps }) => prefetchAccounts(queryClient, deps),
  component: BankAccountsPage,
})

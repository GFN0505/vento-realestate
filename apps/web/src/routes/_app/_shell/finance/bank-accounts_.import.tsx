import { createFileRoute, notFound } from '@tanstack/react-router'
import { prefetchAccounts } from '@/features/finance/accounts/accounts-queries'
import { importsStatements } from '@/features/finance/statements/statement-access'
import { StatementImportRoute } from '@/features/finance/statements/statement-doors'
import type { ImportStatementSearch } from '@/features/finance/statements/statement-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Bank accounts → Import statement (Finance slice 14 plan §7): a bank's CSV or Excel
// export for one account, read in the browser (decision 0033). On `finance.bank_import` with
// Finance create; anyone else gets a 404. Outside Bank accounts' layout, with a back link.
export const Route = createFileRoute('/_app/_shell/finance/bank-accounts_/import')({
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access || !importsStatements(access)) throw notFound()
  },
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (statement-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as ImportStatementSearch,
  loaderDeps: ({ search }) => ({ entity: (search as { entity?: string }).entity }),
  loader: ({ context: { queryClient }, deps }) => prefetchAccounts(queryClient, deps),
  component: StatementImportRoute,
})

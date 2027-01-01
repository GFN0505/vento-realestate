import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { seesStatements } from '@/features/finance/statements/statement-access'
import { StatementRoute } from '@/features/finance/statements/statement-doors'
import { prefetchStatement } from '@/features/finance/statements/statement-queries'
import type { StatementSearch } from '@/features/finance/statements/statement-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// A bank statement's matching page (Finance slice 14 plan §7): its lines by tab, Confirm all
// exact matches, each line's sheet and Not buyer money. On `finance.bank_import`, company money
// (never a member limited to projects); anyone else gets a 404.
export const Route = createFileRoute('/_app/_shell/finance/bank-accounts_/statements/$statementId')(
  {
    beforeLoad: ({ context, params }) => {
      const access = effectiveAccessFrom(context.queryClient)
      if (!access || !seesStatements(access) || !isUuid(params.statementId)) throw notFound()
    },
    codeSplitGroupings: [['loader', 'component']],
    validateSearch: (search: Record<string, unknown>) => search as StatementSearch,
    // The open line, its sheets and the picked sale aren't deps: opening one never refetches.
    loaderDeps: ({ search }) => ({
      tab: (search as StatementSearch).tab,
      page: (search as StatementSearch).page,
    }),
    loader: ({ context: { queryClient }, params, deps }) =>
      prefetchStatement(queryClient, params.statementId, deps.tab ?? 'exact', deps.page),
    component: StatementRoute,
  },
)

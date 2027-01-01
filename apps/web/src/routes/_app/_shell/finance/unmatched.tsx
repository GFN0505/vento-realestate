import { createFileRoute, notFound } from '@tanstack/react-router'
import { seesStatements } from '@/features/finance/statements/statement-access'
import { UnmatchedRoute } from '@/features/finance/unmatched/unmatched-door'
import { prefetchUnmatched } from '@/features/finance/unmatched/unmatched-queries'
import {
  type UnmatchedSearch,
  unmatchedSourceOf,
} from '@/features/finance/unmatched/unmatched-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Receipts → Unmatched money in (Finance slice 12 plan §7): Paystack money that
// couldn't be placed for certain, matched to a sale from here (slice 13), and bank statement
// credits the rules couldn't place (slice 14). Without `finance.paystack` or `finance.bank_import`
// it doesn't exist (404); it is company money, so a member limited to projects has none either.
// Follows the top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/unmatched')({
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    const paystack = access?.features.has('finance.paystack') === true
    const lines = access ? seesStatements(access) : false
    if (!access || access.projectLimited || (!paystack && !lines)) throw notFound()
    return { unmatchedOn: { paystack, lines } }
  },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (unmatched-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as UnmatchedSearch,
  // The open payment or line, its picked sale and its sheets aren't deps: opening one never
  // refetches the list.
  loaderDeps: ({
    search: { item: _, sale: __, line: ___, sheet: ____, journal: _____, ...deps },
  }) => deps,
  // The same list the page will show: no bank lines read without `finance.bank_import`.
  loader: ({ context: { queryClient, unmatchedOn }, deps }) =>
    prefetchUnmatched(queryClient, deps, unmatchedSourceOf(deps, unmatchedOn)),
  component: UnmatchedRoute,
})

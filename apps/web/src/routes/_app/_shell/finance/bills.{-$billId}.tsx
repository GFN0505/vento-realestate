import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { preloadBillForm } from '@/features/finance/bills/bill-form-lazy'
import { BillsRoute } from '@/features/finance/bills/bills-door'
import { prefetchBill, prefetchBills } from '@/features/finance/bills/bills-queries'
import type { BillsSearch } from '@/features/finance/bills/bills-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Bills (Finance slice 8): the list at `/finance/bills`, New bill at
// `/finance/bills/new` and a bill at `/finance/bills/<id>`, one route with an optional id (each
// route adds to Home's first load). Without `finance.vendor_bills` it doesn't exist (404).
export const Route = createFileRoute('/_app/_shell/finance/bills/{-$billId}')({
  beforeLoad: ({ context, params }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access?.features.has('finance.vendor_bills')) throw notFound()
    // Bills are company-level (slice 8 Q13): a member limited to projects has no list and no New
    // bill; a shared bill link says the bill isn't here, in the bill page's words.
    if (access.projectLimited && (params.billId === undefined || params.billId === 'new')) {
      throw notFound()
    }
  },
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the pages' own chunk (bills-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as BillsSearch,
  // Sheets, the form and ⌘K's hint aren't deps: opening one never refetches the page.
  loaderDeps: ({ search: { sheet: _, edit: __, po: ___, payment: ____, pick: _____, ...deps } }) =>
    deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, params: { billId }, deps }) => {
    if (billId === undefined) return prefetchBills(queryClient, deps)
    // New bill's form is its own chunk: on the way there (hover too), it starts downloading.
    if (billId === 'new') return preloadBillForm()
    if (!isUuid(billId)) throw notFound()
    prefetchBill(queryClient, billId)
  },
  component: BillsRoute,
})

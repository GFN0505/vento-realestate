import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { ReceiptsRoute } from '@/features/finance/receipts/receipts-door'
import { prefetchReceipt, prefetchReceipts } from '@/features/finance/receipts/receipts-queries'
import type { ReceiptsSearch } from '@/features/finance/receipts/receipts-search'

// Finance → Receipts (payments slice 2): the list at `/finance/receipts` and a receipt at
// `/finance/receipts/<id>`, one route with an optional id (each route adds to Home's first
// load). Record receipt opens here too (`?sheet=record-receipt&sub=…`), from ⌘K. Follows the top
// bar's company.
export const Route = createFileRoute('/_app/_shell/finance/receipts/{-$receiptId}')({
  // The loader travels with the pages' chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the pages' own chunk (receipts-search.ts), so the parser
  // stays out of Home's first load. Unknown values are ignored there.
  validateSearch: (search: Record<string, unknown>) => search as ReceiptsSearch,
  // Sheets aren't deps: opening one never refetches the page.
  loaderDeps: ({ search: { sheet: _, sub: __, ...deps } }) => deps,
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, params: { receiptId }, deps }) => {
    if (receiptId === undefined) return prefetchReceipts(queryClient, deps)
    if (!isUuid(receiptId)) throw notFound()
    prefetchReceipt(queryClient, receiptId)
  },
  component: ReceiptsRoute,
})

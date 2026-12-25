import { createFileRoute } from '@tanstack/react-router'
import { BooksRoute } from '@/features/finance/accounting/books/books-door'
import { prefetchBooks } from '@/features/finance/accounting/books/books-queries'

// Finance → Accounting → Books settings (Finance slice 3 plan §8): one card per company, or with
// `?entity=` that company's start date, VAT on costs, opening balances and catch-up. Follows the
// top bar's company.
export const Route = createFileRoute('/_app/_shell/finance/accounting/books/')({
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: (search: Record<string, unknown>) => search as { entity?: string },
  loaderDeps: ({ search: { entity } }) => ({ entity }),
  // Not awaited: the skeleton shows at once; a failure shows Try again in place.
  loader: ({ context: { queryClient }, deps }) => prefetchBooks(queryClient, deps),
  component: BooksRoute,
})

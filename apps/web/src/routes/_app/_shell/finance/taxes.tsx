import { createFileRoute, notFound } from '@tanstack/react-router'
import { TaxesRoute } from '@/features/finance/taxes/taxes-door'
import { prefetchTaxes } from '@/features/finance/taxes/taxes-queries'
import type { TaxesSearch } from '@/features/finance/taxes/taxes-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

// Finance → Taxes (Finance slice 10): WHT by company, tax office and month. Without `finance.tax`
// it doesn't exist (404); it is company-level, so a member limited to projects has none either.
export const Route = createFileRoute('/_app/_shell/finance/taxes')({
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access?.features.has('finance.tax') || access.projectLimited) throw notFound()
  },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (taxes-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as TaxesSearch,
  // Only the company and month are deps: panels and sheets never refetch the page.
  loaderDeps: ({ search }) => ({
    entity: (search as { entity?: string }).entity,
    // Only a real month reaches the read; anything else is the default month.
    month:
      typeof search.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month)
        ? search.month
        : undefined,
  }),
  loader: ({ context: { queryClient }, deps }) => prefetchTaxes(queryClient, deps),
  component: TaxesRoute,
})

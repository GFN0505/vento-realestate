import { createFileRoute, notFound } from '@tanstack/react-router'
import { IntegrationsRoute } from '@/features/integrations/paystack/integrations-door'
import { prefetchPaystack } from '@/features/integrations/paystack/paystack-queries'
import type { IntegrationsSearch } from '@/features/integrations/paystack/paystack-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { moduleGuard } from '@/features/shell/module-route'

// Settings → Integrations (Finance slice 11): each company's Paystack card. Without
// `finance.paystack` it doesn't exist (404); it is company-level, so a member limited to projects
// has none either. Finance view opens it (no Settings needed); it follows the top bar's company.
export const Route = createFileRoute('/_app/_shell/settings/integrations')({
  staticData: { module: 'finance' },
  beforeLoad: (context) => {
    const access = effectiveAccessFrom(context.context.queryClient)
    if (!access?.features.has('finance.paystack') || access.projectLimited) throw notFound()
    moduleGuard('finance')(context)
  },
  // The loader travels with the door's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  // Read as typed here and checked in the page's own chunk (paystack-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as IntegrationsSearch,
  // Only the company is a dep: sheets and the panel never refetch the page.
  loaderDeps: ({ search }) => ({ entity: (search as { entity?: string }).entity }),
  loader: ({ context: { queryClient }, deps }) => prefetchPaystack(queryClient, deps.entity),
  component: IntegrationsRoute,
})

import { createFileRoute } from '@tanstack/react-router'
import { PlansPage } from '@/features/payments/plans/plans-page'
import { plansQuery } from '@/features/payments/plans/plans-queries'
import { validatePlansSearch } from '@/features/payments/plans/plans-search'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { moduleGuard } from '@/features/shell/module-route'
import { can } from '@/lib/permissions'

// Settings → Payment plans (payments slice 1, J-FIN-09): the plans a sale picks from.
// Organization-wide: the company switcher hides here (decision 0014). A settings page whose
// section also needs Sales view, like Settings → Sales. Payments slice 4: Finance view (with
// `finance`) opens it without Settings, for its Automatic reminders switch (sections.ts).
export const Route = createFileRoute('/_app/_shell/settings/payment-plans')({
  // Its live re-check is Sales view (as Application form's): Finance reaches it without Settings.
  staticData: { module: 'sales', orgWide: true },
  codeSplitGroupings: [['loader', 'component']],
  beforeLoad: (context) => {
    const access = effectiveAccessFrom(context.context.queryClient)
    const finance = access?.features.has('finance') && can(access.permissions, 'finance', 'view')
    if (!finance) moduleGuard('settings')(context)
    moduleGuard('sales')(context)
  },
  validateSearch: validatePlansSearch,
  loaderDeps: ({ search: { status } }) => ({ status }),
  loader: ({ context: { queryClient }, deps }) =>
    queryClient.prefetchQuery(plansQuery(deps.status ?? 'live')),
  component: PlansPage,
})

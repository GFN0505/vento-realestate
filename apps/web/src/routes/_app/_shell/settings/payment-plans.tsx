import { createFileRoute } from '@tanstack/react-router'
import { PlansPage } from '@/features/payments/plans/plans-page'
import { plansQuery } from '@/features/payments/plans/plans-queries'
import { validatePlansSearch } from '@/features/payments/plans/plans-search'
import { moduleGuard } from '@/features/shell/module-route'

// Settings → Payment plans (payments slice 1, J-FIN-09): the plans a sale picks from.
// Organization-wide: the company switcher hides here (decision 0014). A settings page whose
// section also needs Sales view, like Settings → Sales.
export const Route = createFileRoute('/_app/_shell/settings/payment-plans')({
  staticData: { module: 'settings', orgWide: true },
  codeSplitGroupings: [['loader', 'component']],
  beforeLoad: (context) => {
    moduleGuard('settings')(context)
    moduleGuard('sales')(context)
  },
  validateSearch: validatePlansSearch,
  loaderDeps: ({ search: { status } }) => ({ status }),
  loader: ({ context: { queryClient }, deps }) =>
    queryClient.prefetchQuery(plansQuery(deps.status ?? 'live')),
  component: PlansPage,
})

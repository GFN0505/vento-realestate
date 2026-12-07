import { createFileRoute } from '@tanstack/react-router'
import { SalesSettingsPage } from '@/features/sales/settings/sales-settings-page'
import { salesSettingsQuery } from '@/features/sales/units/units-queries'
import { moduleGuard } from '@/features/shell/module-route'

export const Route = createFileRoute('/_app/_shell/settings/sales')({
  // Organization-wide: the company switcher hides here (decision 0014).
  // A settings page (its shell check is Settings view); the guard adds Sales view, as the section.
  staticData: { module: 'settings', orgWide: true },
  codeSplitGroupings: [['loader', 'component']],
  beforeLoad: (context) => {
    moduleGuard('settings')(context)
    moduleGuard('sales')(context)
  },
  loader: ({ context: { queryClient } }) => queryClient.prefetchQuery(salesSettingsQuery()),
  component: SalesSettingsPage,
})

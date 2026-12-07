import { createFileRoute } from '@tanstack/react-router'
import { SalesSettingsPage } from '@/features/sales/settings/sales-settings-page'
import { salesSettingsQuery } from '@/features/sales/units/units-queries'
import { moduleGuard } from '@/features/shell/module-route'

export const Route = createFileRoute('/_app/_shell/settings/sales')({
  // Organization-wide: the company switcher hides here (decision 0014).
  staticData: { module: 'sales', orgWide: true },
  codeSplitGroupings: [['loader', 'component']],
  beforeLoad: moduleGuard('sales'),
  loader: ({ context: { queryClient } }) => queryClient.prefetchQuery(salesSettingsQuery()),
  component: SalesSettingsPage,
})

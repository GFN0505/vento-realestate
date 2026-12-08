import { createFileRoute } from '@tanstack/react-router'
import { SalesLayout } from '@/features/sales/sales-layout'
import { moduleGuard } from '@/features/shell/module-route'

// Sales' layout (slice 1): Units and Price lists under one guard; Buyers and Subscriptions join
// the tabs in slices 2 and 3.
export const Route = createFileRoute('/_app/_shell/sales')({
  staticData: { module: 'sales' },
  // Before any loader: a module the organization lacks is a 404, a role without view a 403.
  beforeLoad: moduleGuard('sales'),
  component: SalesLayout,
})

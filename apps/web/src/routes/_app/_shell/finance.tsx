import { createFileRoute } from '@tanstack/react-router'
import { FinanceLayout } from '@/features/finance/finance-layout'
import { moduleGuard } from '@/features/shell/module-route'

const guard = moduleGuard('finance')

// Finance: the Overview (Finance slice 1, decision 0055), Receipts and Bank accounts under one
// guard, as Sales' tabs are, and Buyers who owe behind the Overview. `/finance` is the Overview.
export const Route = createFileRoute('/_app/_shell/finance')({
  staticData: { module: 'finance' },
  // Before any loader: a module the organization lacks is a 404, a role without view a 403.
  beforeLoad: guard,
  component: FinanceLayout,
})

import { createFileRoute } from '@tanstack/react-router'
import { FinanceLayout } from '@/features/finance/finance-layout'
import { moduleGuard } from '@/features/shell/module-route'

// Finance (payments slice 2): Receipts and Bank accounts under one guard, as Sales' tabs are.
// `/finance` itself opens Receipts.
export const Route = createFileRoute('/_app/_shell/finance')({
  staticData: { module: 'finance' },
  // Before any loader: a module the organization lacks is a 404, a role without view a 403.
  beforeLoad: moduleGuard('finance'),
  component: FinanceLayout,
})

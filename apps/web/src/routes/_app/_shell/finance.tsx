import { createFileRoute, redirect } from '@tanstack/react-router'
import { FinanceLayout } from '@/features/finance/finance-layout'
import { moduleGuard } from '@/features/shell/module-route'

const guard = moduleGuard('finance')

// Finance (payments slice 2): Receipts and Bank accounts under one guard, as Sales' tabs are.
export const Route = createFileRoute('/_app/_shell/finance')({
  staticData: { module: 'finance' },
  beforeLoad: (ctx) => {
    // Before any loader: a module the organization lacks is a 404, a role without view a 403.
    guard(ctx)
    // `/finance` opens Receipts before anything renders, so Back from Receipts isn't sent forward
    // again. The shell keeps the company.
    if (ctx.location.pathname.replace(/\/$/, '') === '/finance') {
      throw redirect({
        to: '/finance/receipts/{-$receiptId}',
        params: { receiptId: undefined },
        search: (prev) => ({ entity: (prev as { entity?: string }).entity }),
        replace: true,
      })
    }
  },
  component: FinanceLayout,
})

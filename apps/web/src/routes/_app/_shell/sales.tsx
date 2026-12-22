import { createFileRoute, redirect } from '@tanstack/react-router'
import { SalesLayout } from '@/features/sales/sales-layout'
import { moduleGuard } from '@/features/shell/module-route'

const guard = moduleGuard('sales')

// Sales' layout: Units, Price lists, Buyers and Subscriptions under one guard.
export const Route = createFileRoute('/_app/_shell/sales')({
  staticData: { module: 'sales' },
  beforeLoad: (ctx) => {
    // Before any loader: a module the organization lacks is a 404, a role without view a 403.
    guard(ctx)
    // `/sales` opens Units before anything renders, so Back from Units isn't sent forward again.
    if (ctx.location.pathname.replace(/\/$/, '') === '/sales') {
      throw redirect({
        to: '/sales/units',
        search: (prev) => ({ entity: (prev as { entity?: string }).entity }),
        replace: true,
      })
    }
  },
  component: SalesLayout,
})

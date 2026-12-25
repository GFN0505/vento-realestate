import { createFileRoute, notFound } from '@tanstack/react-router'
import { AccountingLayout } from '@/features/finance/accounting/accounting-layout'
import { canOpenAccounting } from '@/features/finance/accounting/accounting-nav'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'
import { ModuleForbiddenError } from '@/features/shell/module-route'

// Finance → Accounting (Finance slice 2 plan §7): the accountant's pages, one level down. Without
// `finance.ledger` it doesn't exist (404, whatever the role); without Accounting view, or limited
// to projects, it's the 403 page. Both before any loader.
export const Route = createFileRoute('/_app/_shell/finance/accounting')({
  beforeLoad: ({ context }) => {
    const access = effectiveAccessFrom(context.queryClient)
    if (!access?.features.has('finance.ledger')) throw notFound()
    if (!canOpenAccounting(access)) throw new ModuleForbiddenError('accounting')
  },
  component: AccountingLayout,
})

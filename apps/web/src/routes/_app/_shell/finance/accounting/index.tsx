import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { AccountingIndex } from '@/features/finance/accounting/accounting-index'
import { accountingItems, accountingLanding } from '@/features/finance/accounting/accounting-nav'
import { effectiveAccessFrom } from '@/features/preview/use-effective-permissions'

const PHONE = '(max-width: 767px)'

// `/finance/accounting` opens the first section (Chart of accounts; Books settings since slice 3);
// phones get the section list once there are two or more, as Settings does.
export const Route = createFileRoute('/_app/_shell/finance/accounting/')({
  beforeLoad: ({ context, search }) => {
    const access = effectiveAccessFrom(context.queryClient)
    const landing = accountingLanding(
      access ? accountingItems(access) : [],
      window.matchMedia(PHONE).matches,
    )
    if (landing === null) throw notFound()
    const entity = (search as { entity?: string }).entity
    if (landing !== 'list') throw redirect({ to: landing, search: { entity }, replace: true })
  },
  component: AccountingIndex,
})

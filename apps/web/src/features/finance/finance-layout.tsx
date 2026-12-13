import { Link, Navigate, Outlet, useMatchRoute } from '@tanstack/react-router'
import { cn } from '@/lib/utils'

const tab =
  'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

const RECEIPT = '/finance/receipts/$receiptId' as '/finance/receipts/{-$receiptId}'

/**
 * Finance's pages under one row of tabs (Sales' layout): Receipts and Bank accounts. A
 * receipt's own page has a back link instead. `/finance` itself opens Receipts.
 */
export function FinanceLayout() {
  const matchRoute = useMatchRoute()
  // No index route: one less route in the entry bundle. The shell keeps the company.
  if (matchRoute({ to: '/finance' })) {
    return (
      <Navigate
        to="/finance/receipts/{-$receiptId}"
        params={{ receiptId: undefined }}
        search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
        replace
      />
    )
  }
  const onReceipt = Boolean(matchRoute({ to: RECEIPT }))
  return (
    <div className="flex flex-col gap-5">
      {!onReceipt && (
        <nav
          aria-label="Finance"
          className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
        >
          <Link
            to="/finance/receipts/{-$receiptId}"
            params={{ receiptId: undefined }}
            search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
            preload="intent"
            activeOptions={{ includeSearch: false }}
            activeProps={{ 'aria-current': 'page', className: 'border-brand text-foreground' }}
            inactiveProps={{
              className: 'border-transparent text-muted-foreground hover:text-foreground',
            }}
            className={cn(tab)}
          >
            Receipts
          </Link>
          <Link
            to="/finance/bank-accounts"
            search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
            preload="intent"
            activeOptions={{ includeSearch: false }}
            activeProps={{ 'aria-current': 'page', className: 'border-brand text-foreground' }}
            inactiveProps={{
              className: 'border-transparent text-muted-foreground hover:text-foreground',
            }}
            className={cn(tab)}
          >
            Bank accounts
          </Link>
        </nav>
      )}
      <Outlet />
    </div>
  )
}

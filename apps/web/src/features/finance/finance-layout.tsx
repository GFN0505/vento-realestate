import { Link, Outlet, useMatchRoute } from '@tanstack/react-router'
import { cn } from '@vento/ui/lib/utils'

const tab =
  'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

const RECEIPT = '/finance/receipts/$receiptId' as '/finance/receipts/{-$receiptId}'

const states = {
  activeProps: { 'aria-current': 'page', className: 'border-brand text-foreground' },
  inactiveProps: { className: 'border-transparent text-muted-foreground hover:text-foreground' },
  preload: 'intent',
  className: cn(tab),
} as const

/** Tabs keep only the company: filters belong to the page they were set on. */
const company = (prev: { entity?: string }) => ({ entity: prev.entity })

/**
 * Finance's pages under one row of tabs (Sales' layout): Overview, Receipts and Bank accounts. A
 * receipt's own page and Buyers who owe (behind the Overview's *Owed to you*) have a back link
 * instead.
 */
export function FinanceLayout() {
  const matchRoute = useMatchRoute()
  const behind =
    Boolean(matchRoute({ to: RECEIPT })) || Boolean(matchRoute({ to: '/finance/buyers-who-owe' }))
  return (
    <div className="flex flex-col gap-5">
      {!behind && (
        <nav
          aria-label="Finance"
          className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
        >
          <Link
            to="/finance"
            search={company}
            activeOptions={{ exact: true, includeSearch: false }}
            {...states}
          >
            Overview
          </Link>
          <Link
            to="/finance/receipts/{-$receiptId}"
            params={{ receiptId: undefined }}
            search={company}
            activeOptions={{ includeSearch: false }}
            {...states}
          >
            Receipts
          </Link>
          <Link
            to="/finance/bank-accounts"
            search={company}
            activeOptions={{ includeSearch: false }}
            {...states}
          >
            Bank accounts
          </Link>
        </nav>
      )}
      <Outlet />
    </div>
  )
}

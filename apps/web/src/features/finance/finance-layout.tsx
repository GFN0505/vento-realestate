import { Link, Outlet, useMatchRoute, useRouterState } from '@tanstack/react-router'
import { cn } from '@vento/ui/lib/utils'
import { useEffect, useRef } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canOpenAccounting } from './accounting/accounting-nav'

const tab =
  'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-1.5 sm:px-2.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

const RECEIPT = '/finance/receipts/$receiptId' as '/finance/receipts/{-$receiptId}'
// A bill's page and New bill (`/finance/bills/new`) both sit behind Bills.
const BILL = '/finance/bills/$billId' as '/finance/bills/{-$billId}'

const states = {
  activeProps: { 'aria-current': 'page', className: 'border-brand text-foreground' },
  inactiveProps: { className: 'border-transparent text-muted-foreground hover:text-foreground' },
  preload: 'intent',
  className: cn(tab),
} as const

/** Tabs keep only the company: filters belong to the page they were set on. */
const company = (prev: { entity?: string }) => ({ entity: prev.entity })

/**
 * Finance's pages under one row of tabs (Sales' layout): Overview, Receipts, Bills (slice 8, with
 * `finance.vendor_bills`), Taxes (slice 10, with `finance.tax`), Bank accounts and, with
 * `finance.ledger` and Accounting view, Accounting (slice 2). A receipt's or bill's own page, New
 * bill, Buyers who owe (behind the Overview's *Owed to you*) and Unmatched money in (behind
 * Receipts, Finance slice 12) have a back link instead.
 */
export function FinanceLayout() {
  const matchRoute = useMatchRoute()
  const access = useEffectiveAccess()
  const accounting = canOpenAccounting(access)
  // Bills are company-level (slice 8 Q13): a member limited to projects has none to see.
  const bills = access.features.has('finance.vendor_bills') && access.projectLimited !== true
  // Taxes (slice 10) are company-level too.
  const taxes = access.features.has('finance.tax') && access.projectLimited !== true
  const behind =
    Boolean(matchRoute({ to: RECEIPT })) ||
    Boolean(matchRoute({ to: BILL })) ||
    Boolean(matchRoute({ to: '/finance/buyers-who-owe' })) ||
    Boolean(matchRoute({ to: '/finance/unmatched' })) ||
    // Three ways to get paid B4: Transfers to check, behind Receipts and Home's queue.
    Boolean(matchRoute({ to: '/finance/transfers-to-check' })) ||
    // Finance slice 14: Import statement and a statement's matching page, behind Bank accounts.
    Boolean(matchRoute({ to: '/finance/bank-accounts/import' })) ||
    Boolean(matchRoute({ to: '/finance/bank-accounts/statements/$statementId' }))
  const tabs = useRef<HTMLElement>(null)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // On a narrow phone the last tab may sit past the edge: bring the open one into view.
  useEffect(() => {
    if (!pathname) return
    const current = tabs.current?.querySelector<HTMLElement>('[aria-current="page"]')
    const nav = tabs.current
    if (!current || !nav) return
    const box = nav.getBoundingClientRect()
    const at = current.getBoundingClientRect()
    if (at.right > box.right) nav.scrollLeft += at.right - box.right + 16
    else if (at.left < box.left) nav.scrollLeft -= box.left - at.left + 16
  }, [pathname])
  return (
    <div className="flex flex-col gap-5">
      {!behind && (
        <nav
          ref={tabs}
          aria-label="Finance"
          className="-mx-4 flex gap-0.5 overflow-x-auto border-b px-4 [scrollbar-width:none] sm:mx-0 sm:gap-1 sm:px-0"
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
          {bills && (
            <Link
              to="/finance/bills/{-$billId}"
              params={{ billId: undefined }}
              search={company}
              activeOptions={{ includeSearch: false }}
              {...states}
            >
              Bills
            </Link>
          )}
          {taxes && (
            <Link
              to="/finance/taxes"
              search={company}
              activeOptions={{ includeSearch: false }}
              {...states}
            >
              Taxes
            </Link>
          )}
          <Link
            to="/finance/bank-accounts"
            search={company}
            activeOptions={{ includeSearch: false }}
            {...states}
          >
            Bank accounts
          </Link>
          {accounting && (
            <Link
              to="/finance/accounting"
              search={company}
              activeOptions={{ includeSearch: false }}
              {...states}
            >
              Accounting
            </Link>
          )}
        </nav>
      )}
      <Outlet />
    </div>
  )
}

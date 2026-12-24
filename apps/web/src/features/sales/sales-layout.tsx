import { Link, Outlet, useLocation, useMatchRoute } from '@tanstack/react-router'
import { cn } from '@vento/ui/lib/utils'
import { useEffect, useRef } from 'react'
import { useFeature } from '@/features/availability/use-available-features'

const tab =
  'inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * Sales' pages under one row of tabs: Units, Price lists, Buyers (with Applications),
 * Subscriptions and, with payments' ageing (`finance`), Overdue buyers (slice 7). A unit's or a
 * subscription's own page has a back link instead. `/sales` itself opens Units.
 */
export function SalesLayout() {
  const matchRoute = useMatchRoute()
  const ageing = useFeature('finance')
  const onUnit =
    Boolean(matchRoute({ to: '/sales/units/$unitId' })) ||
    Boolean(
      matchRoute({
        to: '/sales/subscriptions/$subscriptionId' as '/sales/subscriptions/{-$subscriptionId}',
      }),
    )
  // Applications is a tab of Buyers (slice 4): Buyers stays lit there.
  const onApplications = Boolean(
    matchRoute({
      to: '/sales/applications/{-$applicationId}',
      fuzzy: true,
    }),
  )
  // At 375 px the row scrolls: the page's tab is brought into view (Overdue buyers is last).
  const nav = useRef<HTMLElement>(null)
  const pathname = useLocation({ select: (l) => l.pathname })
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes
  useEffect(() => {
    const row = nav.current
    if (!row || row.scrollWidth <= row.clientWidth) return
    row
      .querySelector('[aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'auto' })
  }, [pathname])
  // `/sales` opens Units (no index route: one less route in the entry bundle). The shell keeps
  // the company and project.
  return (
    <div className="flex flex-col gap-5">
      {!onUnit && (
        <nav
          ref={nav}
          aria-label="Sales"
          className="-mx-4 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
        >
          {(
            [
              ['/sales/units', 'Units'],
              ['/sales/price-lists', 'Price lists'],
              ['/sales/buyers', 'Buyers'],
              ['/sales/subscriptions/{-$subscriptionId}', 'Subscriptions'],
              ...(ageing ? ([['/sales/overdue', 'Overdue buyers']] as const) : []),
            ] as const
          ).map(([to, label]) => (
            <Link
              key={to}
              to={to}
              preload="intent"
              activeOptions={{ includeSearch: false }}
              activeProps={{ 'aria-current': 'page', className: 'border-brand text-foreground' }}
              inactiveProps={
                onApplications && to === '/sales/buyers'
                  ? // The section you're in, not the page: Applications is the page.
                    { 'aria-current': 'true', className: 'border-brand text-foreground' }
                  : {
                      className: 'border-transparent text-muted-foreground hover:text-foreground',
                    }
              }
              className={cn(tab)}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
      <Outlet />
    </div>
  )
}

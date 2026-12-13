import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { StatCard } from '@/components/stat-card'
import { compactNaira } from '@/features/projects/costs/money-words'
import { type SalesTileProps, SalesTileShell, tileLink } from './sales-tile-shell'

const count = (n: number) => n.toLocaleString('en-NG')

function SubscriptionsLink({
  status,
  children,
}: {
  status?: 'offered' | 'active'
  children: ReactNode
}) {
  return (
    <Link
      to="/sales/subscriptions/{-$subscriptionId}"
      params={{ subscriptionId: undefined }}
      search={status ? { status } : {}}
      preload="intent"
      className={tileLink}
    >
      {children}
    </Link>
  )
}

/** *Sold this month* (Sales tile 1): subscriptions gone active since the 1st, and their value. */
export function SoldThisMonthTile(props: SalesTileProps) {
  return (
    <SalesTileShell {...props}>
      {({ soldThisMonth: s }) => (
        <SubscriptionsLink status="active">
          <StatCard
            {...props}
            value={count(s.count)}
            detail={
              s.count > 0
                ? `${compactNaira(s.value)} in contract value`
                : 'None gone active yet this month'
            }
            className="w-full group-hover:border-input-hover"
          />
        </SubscriptionsLink>
      )}
    </SalesTileShell>
  )
}

/** *Offers waiting* (Sales tile 3): offers not yet active, for the deposit or for KYC. */
export function OffersWaitingTile(props: SalesTileProps) {
  return (
    <SalesTileShell {...props}>
      {({ offersWaiting: o }) => (
        <SubscriptionsLink status="offered">
          <StatCard
            {...props}
            value={count(o.count)}
            detail={
              o.count > 0
                ? [
                    o.forDeposit > 0 && `${count(o.forDeposit)} for deposit`,
                    o.forKyc > 0 && `${count(o.forKyc)} for KYC`,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Waiting to go active'
                : 'No offers waiting'
            }
            className="w-full group-hover:border-input-hover"
          />
        </SubscriptionsLink>
      )}
    </SalesTileShell>
  )
}

/** *Sales booked* (executive tile): contract value gone active this year, units sold of all. */
export function SalesBookedTile(props: SalesTileProps) {
  return (
    <SalesTileShell {...props}>
      {({ booked: b }) => (
        <SubscriptionsLink>
          <StatCard
            {...props}
            value={compactNaira(b.valueThisYear)}
            detail={`${count(b.unitsSold)} of ${count(b.unitsTotal)} units sold`}
            className="w-full group-hover:border-input-hover"
          />
        </SubscriptionsLink>
      )}
    </SalesTileShell>
  )
}

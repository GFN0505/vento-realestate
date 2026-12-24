import { Link } from '@tanstack/react-router'
import { moneyText, type SubscriptionRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { ngnBeside, statusBadge } from '../subscription-words'
import { PaidMeter } from './paid-meter'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'

export type ListSort = { sort: 'subscribed' | 'buyer' | 'price'; dir: 'asc' | 'desc' }

function SortHeader({
  label,
  column,
  sort,
  onSort,
  className,
}: {
  label: string
  column: ListSort['sort']
  sort: ListSort
  onSort: (s: ListSort['sort']) => void
  className?: string
}) {
  const on = sort.sort === column
  const Arrow = sort.dir === 'asc' ? ArrowUpIcon : ArrowDownIcon
  return (
    <th
      scope="col"
      className={cn(th, className)}
      aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 uppercase outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
      >
        {label}
        {on && <Arrow aria-hidden className="size-3.5" />}
      </button>
    </th>
  )
}

/**
 * Subscriptions (pattern: list, plan §8): Buyer (with SUB) · Unit · Project · Price (in its
 * currency, the naira muted) · Paid · Status. The whole row opens the subscription.
 */
export function SubscriptionsTable({
  rows,
  sort,
  onSort,
}: {
  rows: readonly SubscriptionRow[]
  sort: ListSort
  onSort: (s: ListSort['sort']) => void
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Subscriptions</caption>
        <colgroup>
          <col />
          <col className="w-24" />
          <col className="hidden lg:table-column lg:w-[22%]" />
          <col className="w-[22%]" />
          <col className="w-28" />
          <col className="w-32" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <SortHeader label="Buyer" column="buyer" sort={sort} onSort={onSort} />
            <th scope="col" className={th}>
              Unit
            </th>
            <th scope="col" className={cn(th, 'max-lg:hidden')}>
              Project
            </th>
            <SortHeader
              label="Price"
              column="price"
              sort={sort}
              onSort={onSort}
              className="text-right [&>button]:flex-row-reverse"
            />
            <th scope="col" className={th}>
              Paid
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((s) => {
            const badge = statusBadge(s.status, s.allocated)
            const ngn = ngnBeside(s.currency, s.contractPriceNgn)
            return (
              <tr key={s.id} className="relative transition-colors hover:bg-muted/50">
                <td className={td}>
                  <Link
                    to="/sales/subscriptions/{-$subscriptionId}"
                    params={{ subscriptionId: s.id }}
                    preload="intent"
                    title={s.buyer.name}
                    className="block max-w-full truncate rounded-sm font-semibold outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {s.buyer.name}
                  </Link>
                  <span className="block truncate text-muted-foreground text-xs tabular-nums">
                    {s.number}
                    {s.imported && ' · Imported'}
                  </span>
                </td>
                <td className={cn(td, 'font-medium tabular-nums')}>{s.unit.number}</td>
                <td className={cn(td, 'max-lg:hidden')}>
                  <span className="block truncate" title={s.project.name}>
                    {s.project.name}
                  </span>
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>
                  <span className="block truncate font-medium">
                    {moneyText(s.contractPrice, s.currency)}
                  </span>
                  {ngn && (
                    <span className="block truncate text-muted-foreground text-xs">{ngn}</span>
                  )}
                </td>
                <td className={td}>
                  {/* An ended sale's rows are void: its % of nothing would read 0%. */}
                  {ENDED.has(s.status) ? (
                    <span className="text-muted-foreground text-xs">Ended</span>
                  ) : (
                    <PaidMeter percent={s.percentPaid} />
                  )}
                </td>
                <td className={td}>
                  <span className="flex flex-col items-start gap-1">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    {s.overdue && <StatusBadge tone="rose">Overdue</StatusBadge>}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const ENDED: ReadonlySet<string> = new Set(['cancelled', 'defaulted'])

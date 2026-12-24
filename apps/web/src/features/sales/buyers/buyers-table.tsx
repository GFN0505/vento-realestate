import { Link } from '@tanstack/react-router'
import { type BuyerRow, CONTACT_KIND_LABELS, countryName, segmentLabel } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { phoneText } from '@/features/contacts/contact-words'
import { kycBadge, OUTLINE_BADGE } from '../kyc/kyc-words'
import type { BuyersSearch } from './buyers-search'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'

type Sort = { sort: NonNullable<BuyersSearch['sort']>; dir: 'asc' | 'desc' }

type Props = {
  rows: readonly BuyerRow[]
  /** KYC needs Compliance view: without it the column isn't there at all. */
  showKyc: boolean
  sort: Sort
  onSort: (sort: Sort['sort']) => void
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
  className,
}: { label: string; column: Sort['sort']; className?: string } & Pick<Props, 'sort' | 'onSort'>) {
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
 * Buyers (pattern: list): Buyer (name, kind) · Phone · Country (segment) · KYC · Since. Sorted by
 * name or since from the headers; the whole row opens the buyer's page.
 */
export function BuyersTable({ rows, showKyc, sort, onSort }: Props) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Buyers</caption>
        <colgroup>
          <col />
          <col className="w-[20%]" />
          <col className="w-[20%]" />
          {showKyc && <col className="w-44" />}
          <col className="hidden lg:table-column lg:w-32" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <SortHeader label="Buyer" column="name" sort={sort} onSort={onSort} />
            <th scope="col" className={th}>
              Phone
            </th>
            <th scope="col" className={th}>
              Country
            </th>
            {showKyc && (
              <th scope="col" className={th}>
                KYC
              </th>
            )}
            <SortHeader
              label="Since"
              column="since"
              sort={sort}
              onSort={onSort}
              className="max-lg:hidden"
            />
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((b) => {
            const badge = b.kyc && kycBadge(b.kyc.status, b.kyc.idExpired)
            return (
              <tr key={b.id} className="relative transition-colors hover:bg-muted/50">
                <td className={td}>
                  <Link
                    to="/contacts/{-$contactId}"
                    params={{ contactId: b.id }}
                    search={{ from: 'buyers' }}
                    preload="intent"
                    title={b.name}
                    className="block max-w-full truncate rounded-sm font-semibold outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {b.name}
                  </Link>
                  <span className="block truncate text-muted-foreground text-xs">
                    {CONTACT_KIND_LABELS[b.kind]}
                    {b.archivedAt && ' · archived'}
                  </span>
                </td>
                <td className={cn(td, 'truncate tabular-nums')}>{phoneText(b.phone) ?? '—'}</td>
                <td className={td}>
                  <span className="block truncate">{b.country ? countryName(b.country) : '—'}</span>
                  <span className="block truncate text-muted-foreground text-xs">
                    {segmentLabel(b.segment)}
                  </span>
                </td>
                {showKyc && (
                  <td className={td}>
                    {badge && (
                      <StatusBadge tone={badge.tone} className={cn(badge.outline && OUTLINE_BADGE)}>
                        {badge.label}
                      </StatusBadge>
                    )}
                  </td>
                )}
                <td className={cn(td, 'tabular-nums max-lg:hidden')}>{formatDate(b.since)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

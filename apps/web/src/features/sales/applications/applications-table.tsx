import type { ApplicationRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { APPLICATIONS_COPY, applicantText, statusBadge, statusDetail } from './applications-words'
import { ReviewLink } from './review-link'
import { type RowActionProps, RowActions } from './row-actions'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'
const sub = 'block truncate text-muted-foreground text-xs'

export type ApplicationsSort = { sort: 'sent' | 'applicant' | 'submitted'; dir: 'asc' | 'desc' }

type Props = RowActionProps & {
  rows: readonly ApplicationRow[]
  sort: ApplicationsSort
  onSort: (sort: 'sent' | 'applicant') => void
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
}: { label: string; column: 'sent' | 'applicant' } & Pick<Props, 'sort' | 'onSort'>) {
  const on = sort.sort === column
  const Arrow = sort.dir === 'asc' ? ArrowUpIcon : ArrowDownIcon
  return (
    <th
      scope="col"
      className={th}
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
 * Applications (pattern: list; spec UI copy): Applicant (name, APP number) · Project · Interest ·
 * Sent (date, by) · Status (word, then when). Sorted by applicant or sent from the headers. A row
 * opens its review.
 */
export function ApplicationsTable({ rows, sort, onSort, actions }: Props) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Applications</caption>
        <colgroup>
          <col />
          <col className="w-[20%]" />
          <col className="hidden lg:table-column lg:w-[18%]" />
          <col className="w-36" />
          <col className="w-44" />
          <col className="w-14" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <SortHeader label="Applicant" column="applicant" sort={sort} onSort={onSort} />
            <th scope="col" className={th}>
              Project
            </th>
            <th scope="col" className={cn(th, 'max-lg:hidden')}>
              Interest
            </th>
            <SortHeader label="Sent" column="sent" sort={sort} onSort={onSort} />
            <th scope="col" className={th}>
              Status
            </th>
            <th scope="col" className={th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => {
            const badge = statusBadge(row.status)
            const name = applicantText(row)
            return (
              <tr key={row.id} className="relative transition-colors hover:bg-muted/50">
                <td className={td}>
                  <ReviewLink
                    row={row}
                    title={name ?? undefined}
                    className={cn(
                      'block max-w-full truncate after:absolute after:inset-0 hover:underline hover:underline-offset-4',
                      name ? 'font-semibold' : 'text-muted-foreground italic',
                    )}
                  >
                    {name ?? APPLICATIONS_COPY.noName}
                  </ReviewLink>
                  <span className={cn(sub, 'tabular-nums')}>{row.number}</span>
                </td>
                <td className={td}>
                  <span className="block truncate" title={row.project.name}>
                    {row.project.name}
                  </span>
                </td>
                <td className={cn(td, 'max-lg:hidden')}>
                  <span className="block truncate" title={row.interest ?? undefined}>
                    {row.interest ?? '—'}
                  </span>
                </td>
                <td className={td}>
                  <span className="block truncate tabular-nums">{formatDate(row.sentAt)}</span>
                  <span className={sub} title={row.sentByName}>
                    by {row.sentByName}
                  </span>
                </td>
                <td className={td}>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  <span className={cn(sub, 'mt-1 tabular-nums')}>{statusDetail(row)}</span>
                </td>
                <td className={cn(td, 'text-right')}>
                  <RowActions row={row} actions={actions} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

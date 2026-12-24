import { Link } from '@tanstack/react-router'
import { dueDateText, type OverdueRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { NotebookPenIcon } from 'lucide-react'
import { BuyerFacts, LastContact, OverdueAmount } from './overdue-cells'
import { OverdueRowMenu } from './overdue-row-menu'
import { bucketBadge, OVERDUE_COPY, plural } from './overdue-words'
import type { OverdueSelection } from './use-overdue-selection'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5'
const td = 'h-[64px] px-3 py-2.5 align-middle first:pl-5'

export type RowActions = {
  /** null: Log call isn't theirs (Sales create). */
  onLogCall: ((row: OverdueRow) => void) | null
  /** null: they can't send reminders (Sales edit). Else ⋯ **Send reminder** for one buyer. */
  onRemind: ((row: OverdueRow) => void) | null
  /** null: they can't send reminders (Sales edit), so rows have no boxes. */
  selection: OverdueSelection | null
  online: boolean
}

/**
 * Overdue buyers (pattern: list, plan §6): ☐ · Buyer · Unit · Overdue · Oldest · Last contact ·
 * **Log call** · ⋯. The buyer's name opens the sale. Oldest first, unless sorted by amount.
 */
export function OverdueTable({
  rows,
  actions,
}: { rows: readonly OverdueRow[] } & { actions: RowActions }) {
  const { selection, onLogCall, onRemind, online } = actions
  const page = selection?.pageState(rows) ?? false
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{OVERDUE_COPY.title}</caption>
        <colgroup>
          {selection && <col className="w-12" />}
          <col />
          <col className="w-[12%]" />
          <col className="w-36" />
          <col className="hidden lg:table-column lg:w-[13%]" />
          <col className="hidden xl:table-column xl:w-[16%]" />
          {onLogCall && <col className="w-28" />}
          <col className="w-14" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            {selection && (
              <th scope="col" className={th}>
                <Checkbox
                  aria-label="Select every buyer on this page"
                  checked={page}
                  onCheckedChange={() => selection.togglePage(rows)}
                  className="align-middle"
                />
              </th>
            )}
            <th scope="col" className={th}>
              Buyer
            </th>
            <th scope="col" className={th}>
              Unit
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Overdue
            </th>
            <th scope="col" className={cn(th, 'max-lg:hidden')}>
              Oldest
            </th>
            <th scope="col" className={cn(th, 'max-xl:hidden')}>
              Last contact
            </th>
            {onLogCall && (
              <th scope="col" className={th}>
                <span className="sr-only">Log call</span>
              </th>
            )}
            <th scope="col" className={th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => {
            const badge = bucketBadge(row.bucket)
            const picked = selection?.has(row.subscriptionId) ?? false
            return (
              <tr
                key={row.subscriptionId}
                className={cn(
                  'relative transition-colors hover:bg-muted/50',
                  picked && 'bg-muted/50',
                )}
              >
                {selection && (
                  <td className={td}>
                    <Checkbox
                      aria-label={`Select ${row.buyer.name}`}
                      checked={picked}
                      disabled={!picked && selection.full}
                      onCheckedChange={() => selection.toggle(row)}
                      className="relative z-10 align-middle"
                    />
                  </td>
                )}
                <td className={td}>
                  <Link
                    to="/sales/subscriptions/{-$subscriptionId}"
                    params={{ subscriptionId: row.subscriptionId }}
                    search={(prev) => ({ entity: prev.entity, project: prev.project })}
                    preload="intent"
                    className="block max-w-full break-words rounded-sm font-semibold outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {row.buyer.name}
                  </Link>
                  <BuyerFacts row={row} />
                </td>
                <td className={td}>
                  <span className="block break-words font-medium">{row.unit.number}</span>
                  <span className="block break-words text-muted-foreground text-xs">
                    {row.project.name}
                  </span>
                </td>
                <td className={cn(td, 'text-right')}>
                  <OverdueAmount row={row} />
                  <span className="mt-1 inline-flex lg:hidden">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  </span>
                </td>
                <td className={cn(td, 'max-lg:hidden')}>
                  <span className="flex flex-col items-start gap-1">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {dueDateText(row.oldestDueOn)} ·{' '}
                      <span className="whitespace-nowrap">{plural(row.days, 'day')}</span>
                    </span>
                  </span>
                </td>
                <td className={cn(td, 'max-xl:hidden')}>
                  <LastContact row={row} />
                </td>
                {onLogCall && (
                  <td className={td}>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!online}
                      onClick={() => onLogCall(row)}
                      aria-label={`Log call with ${row.buyer.name}`}
                      className="relative z-10"
                    >
                      <NotebookPenIcon aria-hidden />
                      {OVERDUE_COPY.logCall}
                    </Button>
                  </td>
                )}
                <td className={cn(td, 'text-right')}>
                  <OverdueRowMenu row={row} onRemind={onRemind} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

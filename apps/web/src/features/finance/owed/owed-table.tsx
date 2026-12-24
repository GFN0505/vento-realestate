import type { OwedRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { BuyerName, type OwedActions, OwedAmount, RemindButton } from './owed-cells'
import { nextDueBeyond, nextDueText, OWED_COPY, oldestLine, owedBadge } from './owed-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-3 align-middle first:pl-5 last:pr-5'

/**
 * Buyers who owe (pattern: list, plan §6): Buyer · Unit · Company · Owed · Status · Next due ·
 * **Send reminder**. Company goes when one company is picked, and sits under the project until
 * the screen has room for it; Next due sits under Status until then. Status is the oldest
 * unpaid row's bucket, or Due this week (not an age, hence not "Oldest"). Oldest first, unless sorted
 * by amount. Nothing is cut off: names wrap by word, amounts stay whole.
 */
export function OwedTable({
  rows,
  actions,
  showCompany,
}: {
  rows: readonly OwedRow[]
  actions: OwedActions
  showCompany: boolean
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{OWED_COPY.title}</caption>
        <colgroup>
          <col />
          <col className="w-[14%]" />
          {showCompany && <col className="hidden xl:table-column xl:w-[16%]" />}
          <col className="w-40" />
          <col className="w-40" />
          <col className="hidden 2xl:table-column 2xl:w-32" />
          {actions.onRemind && <col className="w-40" />}
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Buyer
            </th>
            <th scope="col" className={th}>
              Unit
            </th>
            {showCompany && (
              <th scope="col" className={cn(th, 'max-xl:hidden')}>
                Company
              </th>
            )}
            <th scope="col" className={cn(th, 'text-right')}>
              Owed
            </th>
            <th scope="col" className={th}>
              Status
            </th>
            <th scope="col" className={cn(th, 'max-2xl:hidden')}>
              Next due
            </th>
            {actions.onRemind && (
              <th scope="col" className={th}>
                <span className="sr-only">{OWED_COPY.sendReminder}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => {
            const badge = owedBadge(row)
            const oldest = oldestLine(row)
            const next = nextDueBeyond(row)
            return (
              <tr key={row.subscriptionId} className="transition-colors hover:bg-muted/50">
                <td className={td}>
                  <BuyerName row={row} canOpenSale={actions.canOpenSale} className="block" />
                  <span className="block text-muted-foreground text-xs tabular-nums">
                    {row.number}
                  </span>
                </td>
                <td className={td}>
                  <span className="block font-medium">{row.unit.number}</span>
                  <span className="block text-muted-foreground text-xs">{row.project.name}</span>
                  {showCompany && (
                    <span className="block text-muted-foreground text-xs xl:hidden">
                      {row.entity.name}
                    </span>
                  )}
                </td>
                {showCompany && (
                  <td className={cn(td, 'text-[13px] max-xl:hidden')}>{row.entity.name}</td>
                )}
                <td className={cn(td, 'text-right')}>
                  <OwedAmount row={row} />
                </td>
                <td className={td}>
                  <span className="flex flex-col items-start gap-1">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    {oldest && (
                      <span className="text-muted-foreground text-xs tabular-nums">{oldest}</span>
                    )}
                    {next && (
                      <span className="text-muted-foreground text-xs tabular-nums 2xl:hidden">
                        Next due {next}
                      </span>
                    )}
                  </span>
                </td>
                <td className={cn(td, 'text-[13px] tabular-nums max-2xl:hidden')}>
                  {nextDueText(row)}
                </td>
                {actions.onRemind && (
                  <td className={td}>
                    <RemindButton row={row} actions={actions} />
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

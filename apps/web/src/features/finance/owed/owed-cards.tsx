import type { OwedRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { BuyerName, type OwedActions, OwedAmount, RemindButton } from './owed-cells'
import { nextDueBeyond, OWED_COPY, oldestLine, owedBadge } from './owed-words'

/**
 * Phones (plan §6): one card per buyer, the name and how late first, the amount on its own line,
 * then the unit, project and company, since when and the next due date; **Send reminder** as a
 * 44 px button. No boxes: one buyer at a time. Nothing is cut off: long names and lines wrap.
 */
export function OwedCards({
  rows,
  actions,
  showCompany,
}: {
  rows: readonly OwedRow[]
  actions: OwedActions
  showCompany: boolean
}) {
  return (
    <ul aria-label={OWED_COPY.title} className="flex flex-col gap-2">
      {rows.map((row) => {
        const badge = owedBadge(row)
        const oldest = oldestLine(row)
        const next = nextDueBeyond(row)
        const when = [oldest && `Since ${oldest}`, next && `Next due ${next}`].filter(Boolean)
        const place = [row.unit.number, row.project.name, showCompany ? row.entity.name : null]
        return (
          <li
            key={row.subscriptionId}
            className="flex flex-col gap-3 rounded-xl border bg-card px-3.5 py-3"
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <BuyerName
                  row={row}
                  canOpenSale={actions.canOpenSale}
                  className="-my-1 flex min-h-11 min-w-0 items-center text-base"
                />
                <span className="shrink-0 pt-1">
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </span>
              </div>
              <span className="text-[15px]">
                <OwedAmount row={row} />
              </span>
              <span className="text-muted-foreground text-xs">
                {place.filter(Boolean).join(' · ')}
              </span>
              {when.length > 0 && (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {when.join(' · ')}
                </span>
              )}
            </div>
            <RemindButton row={row} actions={actions} />
          </li>
        )
      })}
    </ul>
  )
}

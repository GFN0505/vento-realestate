import { type FxRateRow, fxDayText, fxSourceLabel } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { RateRowMenu, type RowActions } from './rate-row-menu'
import { RateFigure, RateStatus } from './rate-status'

/**
 * Phones (plan §7): one card per rate, the date and currency, the rate large, the source and
 * status beneath, and the ⋯ (a 44 px target) on the right.
 */
export function RatesCards({ rows, actions }: { rows: readonly FxRateRow[]; actions: RowActions }) {
  return (
    <ul aria-label="FX rates" className="flex flex-col gap-2">
      {rows.map((r) => (
        <li
          key={r.id}
          className={cn(
            'flex items-start gap-2 rounded-xl border bg-card py-3 pr-1.5 pl-3.5',
            r.withdrawn && 'text-muted-foreground',
          )}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[13px] tabular-nums">
              <span className="font-semibold">{r.currency}</span>
              <span className="text-muted-foreground"> · {fxDayText(r.date)}</span>
            </span>
            <RateFigure r={r} className="font-semibold text-lg tabular-nums leading-tight" />
            <span className="text-muted-foreground text-xs">
              {fxSourceLabel(r.source)}
              {r.note && <> · {r.note}</>}
            </span>
            <div className="pt-1">
              <RateStatus r={r} />
            </div>
          </div>
          <RateRowMenu r={r} actions={actions} />
        </li>
      ))}
    </ul>
  )
}

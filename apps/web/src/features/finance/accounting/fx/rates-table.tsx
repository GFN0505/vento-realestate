import { type FxRateRow, fxDayText, fxSourceLabel } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { enteredText } from './fx-words'
import { RateRowMenu, type RowActions } from './rate-row-menu'
import { RateFigure, RateStatus } from './rate-status'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-3'
const td = 'px-3 py-3 align-top first:pl-5 last:pr-3'

/**
 * The rates (tablets and computers): Date · Currency · Rate (₦ per 1) · Source · Note · Entered
 * by · Status · ⋯. Columns follow the table's own width (Accounting's section card leaves about
 * 715 px at 1280): the note sits under the source below 56rem, and Entered by shows from 64rem.
 */
export function RatesTable({ rows, actions }: { rows: readonly FxRateRow[]; actions: RowActions }) {
  return (
    <div className="@container overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">FX rates</caption>
        <colgroup>
          <col className="w-28" />
          <col className="w-20" />
          <col className="w-36" />
          <col />
          <col className="hidden w-[18%] @4xl:table-column" />
          <col className="hidden w-40 @5xl:table-column" />
          <col className="w-36" />
          <col className="w-14" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Date
            </th>
            <th scope="col" className={th}>
              Currency
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Rate (₦ per 1)
            </th>
            <th scope="col" className={th}>
              Source
            </th>
            <th scope="col" className={cn(th, 'hidden @4xl:table-cell')}>
              Note
            </th>
            <th scope="col" className={cn(th, 'hidden @5xl:table-cell')}>
              Entered by
            </th>
            <th scope="col" className={th}>
              Status
            </th>
            <th scope="col" className={th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr
              key={r.id}
              className={cn(
                'transition-colors hover:bg-muted/50',
                r.withdrawn && 'text-muted-foreground',
              )}
            >
              <td className={cn(td, 'whitespace-nowrap tabular-nums')}>{fxDayText(r.date)}</td>
              <td className={cn(td, 'font-medium')}>{r.currency}</td>
              <td className={cn(td, 'text-right font-medium tabular-nums')}>
                <RateFigure r={r} />
              </td>
              <td className={td}>
                <span className="block">{fxSourceLabel(r.source)}</span>
                {r.note && (
                  <span
                    className="mt-0.5 line-clamp-2 text-muted-foreground text-xs [overflow-wrap:anywhere] @4xl:hidden"
                    title={r.note}
                  >
                    {r.note}
                  </span>
                )}
                {/* Entered by has its own column from 64rem; until then it sits here. */}
                <span
                  className="mt-0.5 block truncate text-muted-foreground text-xs @5xl:hidden"
                  title={enteredText(r)}
                >
                  {enteredText(r)}
                </span>
              </td>
              <td className={cn(td, 'hidden @4xl:table-cell')}>
                <span
                  className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]"
                  title={r.note ?? undefined}
                >
                  {r.note ?? <span className="text-muted-foreground">–</span>}
                </span>
              </td>
              <td className={cn(td, 'hidden text-[13px] @5xl:table-cell')}>
                <span className="block truncate" title={enteredText(r)}>
                  {enteredText(r)}
                </span>
              </td>
              <td className={td}>
                <RateStatus r={r} />
              </td>
              <td className={cn(td, 'py-2')}>
                <RateRowMenu r={r} actions={actions} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

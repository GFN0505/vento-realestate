import type { MaterialRow } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { wholeNaira } from '@/features/projects/costs/money-words'
import { naira, perUnit, sourceName } from './rates-words'
import { Sparkline } from './sparkline'
import { VsBoq } from './vs-boq'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[52px] px-3 align-middle first:pl-5 last:pr-5'

type Props = { rows: readonly MaterialRow[]; onOpen: (id: string) => void; onIntent: () => void }

/**
 * Material rates (board MaterialRates): Material (its unit under it) · Latest · BoQ avg · vs BoQ · 6 months ·
 * Source · Updated (the date never truncates; a long supplier does, with its name in a title). The whole row opens the material; its name is the keyboard target. The 6-month line
 * goes below 1280 px (it's in the material's sheet).
 */
export function RatesTable({ rows, onOpen, onIntent }: Props) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Material rates</caption>
        <colgroup>
          <col />
          <col className="w-[12%]" />
          <col className="w-[13%]" />
          <col className="w-[10%]" />
          <col className="hidden xl:table-column xl:w-[12%]" />
          <col className="w-48" />
          <col className="w-[13%]" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Material
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Latest
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              BoQ avg
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              vs BoQ
            </th>
            <th scope="col" className={cn(th, 'text-center max-xl:hidden')}>
              6 months
            </th>
            <th scope="col" className={th}>
              Source
            </th>
            <th scope="col" className={th}>
              Updated
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((m) => (
            <tr
              key={m.id}
              onClick={() => onOpen(m.id)}
              onPointerEnter={onIntent}
              className="cursor-pointer transition-colors hover:bg-muted/50"
            >
              <td className={td}>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onOpen(m.id)
                  }}
                  onFocus={onIntent}
                  title={m.name}
                  className="block max-w-full truncate rounded-sm text-left font-semibold outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {m.name}
                </button>
                <span className="block truncate text-muted-foreground text-xs">
                  {perUnit(m.unit)}
                </span>
              </td>
              <td className={cn(td, 'text-right font-medium tabular-nums')}>
                {m.latest ? naira(m.latest.rate) : <span className="text-muted-foreground">—</span>}
              </td>
              <td className={cn(td, 'text-right tabular-nums')}>
                {m.boqRate ? (
                  <span title={`Quantity-weighted average: ${naira(m.boqRate)}`}>
                    {wholeNaira(m.boqRate)}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className={cn(td, 'text-right')}>
                <VsBoq percent={m.vsBoqPercent} />
              </td>
              <td className={cn(td, 'text-center max-xl:hidden')}>
                <Sparkline history={m.history} />
              </td>
              <td className={cn(td, 'truncate')} title={sourceName(m.latest)}>
                {sourceName(m.latest)}
              </td>
              <td className={cn(td, 'whitespace-nowrap tabular-nums')}>
                {m.latest ? (
                  formatDate(m.latest.rateOn)
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

import type { MaterialRow } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { ChevronRightIcon } from 'lucide-react'
import { compactNaira } from '@/features/projects/costs/money-words'
import { boqAverage, sourceName } from './rates-words'
import { VsBoq } from './vs-boq'

/**
 * Phones (board MaterialRatesMobile): one card per material. Name and latest price; then
 * "BoQ ₦8,600 · BUA Distributors · 25 Nov" and vs BoQ. A tap opens the material.
 */
export function RatesCards({
  rows,
  onOpen,
  onIntent,
}: {
  rows: readonly MaterialRow[]
  onOpen: (id: string) => void
  onIntent: () => void
}) {
  return (
    <ul aria-label="Material rates" className="flex flex-col gap-2">
      {rows.map((m) => (
        <li key={m.id}>
          <button
            type="button"
            onClick={() => onOpen(m.id)}
            onPointerDown={onIntent}
            className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 font-semibold text-sm">{m.name}</span>
                <span className="shrink-0 font-semibold text-sm tabular-nums">
                  {m.latest ? `${compactNaira(m.latest.rate)} / ${m.unit}` : '—'}
                </span>
              </span>
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 text-muted-foreground text-xs tabular-nums">
                  {m.boqRate ? `BoQ ${boqAverage(m.boqRate)}` : 'No BoQ items linked'}
                </span>
                <VsBoq percent={m.vsBoqPercent} className="shrink-0 text-xs" />
              </span>
              <span className="flex flex-wrap justify-between gap-x-2 text-muted-foreground text-xs">
                <span className="min-w-0 truncate">{sourceName(m.latest)}</span>
                {m.latest && (
                  <span className="shrink-0 tabular-nums">{formatDate(m.latest.rateOn)}</span>
                )}
              </span>
            </span>
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ul>
  )
}

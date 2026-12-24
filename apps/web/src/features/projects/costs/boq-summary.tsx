import { PHASE_LABELS, type BoqSummary as Summary } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { ChevronDownIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { atTodayLine, boqTotalLine, COSTS_COPY, revisedFrom } from './costs-words'
import { differs, signedNaira } from './money-words'

/**
 * The BoQ's summary strip (plan §9): the total and item count, "Revised from …" once it moved
 * from the original budget, and the amber "At today's rates" with **Why?**, which opens the
 * phases it comes from in place. The tab's actions sit at its right.
 */
export function BoqSummary({ summary, actions }: { summary: Summary; actions?: ReactNode }) {
  const revised = revisedFrom(summary.total, summary.originalTotal)
  const today = atTodayLine(summary.atTodayRates)
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-heading font-semibold text-lg tabular-nums">
          {boqTotalLine(summary.total, summary.itemCount)}
        </p>
        {revised && <p className="text-sm text-muted-foreground tabular-nums">{revised}</p>}
        {today && <AtToday line={today} summary={summary} />}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

function AtToday({ line, summary }: { line: string; summary: Summary }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const phases = summary.phases.filter((p) => differs(p.atTodayRates, '0'))
  return (
    <div className="flex flex-col gap-2">
      <p className="flex flex-wrap items-center gap-x-2 text-sm">
        <span className="font-semibold text-status-amber-fg tabular-nums">{line}</span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-0.5 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
        >
          Why?
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'size-3.5 transition-transform motion-reduce:transition-none',
              open && 'rotate-180',
            )}
          />
        </button>
      </p>
      <div id={id} hidden={!open} className="max-w-md text-sm text-muted-foreground">
        <p>{COSTS_COPY.atTodayWhy}</p>
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {phases.map((p) => (
            <li key={p.phaseId} className="flex justify-between gap-4 tabular-nums">
              <span>{PHASE_LABELS[p.phase]}</span>
              <span className="font-medium text-foreground">{signedNaira(p.atTodayRates)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

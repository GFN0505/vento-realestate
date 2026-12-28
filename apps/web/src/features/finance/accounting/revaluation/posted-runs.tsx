import { Link } from '@tanstack/react-router'
import type { RunSummary } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { rateText } from '../fx/fx-words'
import { loadRevaluationSheets } from './revaluation-sheets-door'
import {
  openEntryText,
  REVALUATION_COPY,
  runDateText,
  runMovedText,
  runPostedText,
} from './revaluation-words'

const LINK =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

const warm = () => void loadRevaluationSheets().catch(() => {})

type Props = {
  entityId: string
  runs: readonly RunSummary[]
  /** The date on screen: its runs say so. */
  on: string | null
  onSee: (run: RunSummary, trigger: HTMLElement) => void
}

/**
 * Every run for the company, newest first (plan §7 "Posted on this date", with the others): when,
 * who, the entry, the rates and what moved. Each opens its stored inputs read-only, and its entry.
 */
export function PostedRuns({ entityId, runs, on, onSee }: Props) {
  return (
    <section aria-labelledby="reval-runs" className="flex flex-col gap-2.5">
      <h2 id="reval-runs" className="font-heading font-semibold text-[15px]">
        {REVALUATION_COPY.runs}
      </h2>
      {runs.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{REVALUATION_COPY.noRuns}</p>
      ) : (
        <ol
          aria-label={REVALUATION_COPY.runs}
          className="flex flex-col divide-y rounded-[12px] border bg-card"
        >
          {runs.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 px-4 py-3 text-[13px] sm:px-5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold text-sm">{runDateText(r)}</span>
                {r.on === on && <StatusBadge tone="blue">This date</StatusBadge>}
              </div>
              <p className="text-muted-foreground tabular-nums">{runPostedText(r)}</p>
              <p className="tabular-nums">
                {runMovedText(r)}
                {r.rates.length > 0 && (
                  <span className="text-muted-foreground">
                    {' · '}
                    {r.rates
                      .map((x) => `${x.currency} ${rateText(x.rate)} · ${x.label}`)
                      .join(', ')}
                  </span>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-x-4">
                <Button
                  variant="link"
                  onClick={(e) => onSee(r, e.currentTarget)}
                  onPointerEnter={warm}
                  onFocus={warm}
                  aria-label={`${REVALUATION_COPY.seeInputs} for ${r.number}`}
                  className="h-auto min-h-11 p-0 text-[13px] md:min-h-8"
                >
                  {REVALUATION_COPY.seeInputs}
                </Button>
                <Link
                  to="/finance/accounting/journals/{-$entryId}"
                  params={{ entryId: r.entryId }}
                  search={{ entity: entityId }}
                  preload="intent"
                  className={LINK}
                >
                  {openEntryText(r.number)}
                </Link>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

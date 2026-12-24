import { hasHistory, priceWords, SCORECARD_MIN_POS, type VendorScorecard } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { basedOn, wholePercent } from './vendor-words'

type Measure = { label: string; value: string | null; bar: number | null; words: string }

function measures(s: VendorScorecard): Measure[] {
  const pct = (v: string | null) => (v === null ? null : Math.max(0, Math.min(100, Number(v))))
  return [
    {
      label: 'On time',
      value: s.onTimePercent && wholePercent(s.onTimePercent),
      bar: pct(s.onTimePercent),
      words: 'of deliveries on or before the deliver-by date',
    },
    {
      label: 'Price',
      value: s.priceVsLibraryPercent && priceWords(s.priceVsLibraryPercent),
      bar: null,
      words: 'PO rates against the rates library',
    },
    {
      label: 'Accepted',
      value: s.acceptedPercent && wholePercent(s.acceptedPercent),
      bar: pct(s.acceptedPercent),
      words: 'of goods delivered were accepted',
    },
  ]
}

/**
 * Scorecard (board ContractorProfile, without the star score: there's no composite score,
 * spec question 8): on time, price against the library and share accepted, worked out from
 * purchase orders on the viewer's projects. Under 3 POs it says so instead of guessing.
 */
export function Scorecard({ scorecard }: { scorecard: VendorScorecard }) {
  const enough = hasHistory(scorecard)
  return (
    <section
      aria-labelledby="scorecard-title"
      className="flex flex-col rounded-[10px] border bg-card"
    >
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <h2 id="scorecard-title" className="font-heading font-semibold text-[15px]">
          Scorecard
        </h2>
        {enough && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {basedOn(scorecard.basedOn)}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
        {enough ? (
          <dl className="flex flex-col gap-3">
            {measures(scorecard).map((m) => (
              <div key={m.label} className="flex items-center gap-3 text-[13px]">
                <dt className="w-20 shrink-0">{m.label}</dt>
                <dd className="flex flex-1 items-center gap-3" title={m.words}>
                  {m.bar !== null && (
                    <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <span
                        className={cn(
                          'block h-full rounded-full',
                          m.bar >= 90 ? 'bg-status-emerald' : 'bg-status-amber',
                        )}
                        style={{ width: `${m.bar}%` }}
                      />
                    </span>
                  )}
                  <span
                    className={cn(
                      'text-right font-semibold tabular-nums',
                      m.bar === null ? 'flex-1' : 'w-12 shrink-0',
                    )}
                  >
                    {m.value ?? '—'}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="font-semibold text-[13px]">Not enough history</p>
            <p className="text-pretty text-[13px] text-muted-foreground">
              Scores show once {SCORECARD_MIN_POS} purchase orders on your projects have had
              deliveries.
            </p>
          </div>
        )}
        {enough && (
          <p className="text-muted-foreground text-xs">From purchase orders on your projects.</p>
        )}
      </div>
    </section>
  )
}

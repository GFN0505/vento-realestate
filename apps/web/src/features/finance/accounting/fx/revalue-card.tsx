import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { fxDayText, revalueAtText } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ScaleIcon } from 'lucide-react'
import { revaluationCompanyQuery } from '../revaluation/revaluation-queries'
import { nextToRevalue } from '../revaluation/revaluation-search'

const ACTION = 'shrink-0 max-md:h-11 max-sm:w-full'

/**
 * Revalue, at the foot of FX rates (plan §7), for the top bar's company: "Victoria Gardens Dev.
 * Ltd · last revalued 30 Nov 2026" with **Revalue at 31 Dec 2026** (the oldest month-end not
 * revalued yet, else the latest). With All companies it asks for a company first (owner Q9).
 */
export function RevalueCard({ entityId }: { entityId: string | undefined }) {
  return (
    <section
      aria-labelledby="fx-revalue"
      className="flex flex-col gap-3 rounded-[10px] border bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <ScaleIcon aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="fx-revalue" className="font-heading font-semibold text-[15px]">
            Month-end revaluation
          </h2>
          {entityId ? (
            <ForCompany entityId={entityId} />
          ) : (
            <p className="text-[13px] text-muted-foreground">
              Pick a company to revalue its balances.
            </p>
          )}
        </div>
      </div>
      {!entityId && (
        <Button asChild variant="outline" className={ACTION}>
          <Link to="/finance/accounting/revaluation" preload="intent">
            Pick a company
          </Link>
        </Button>
      )}
      {entityId && <CompanyAction entityId={entityId} />}
    </section>
  )
}

function ForCompany({ entityId }: { entityId: string }) {
  const q = useQuery(revaluationCompanyQuery(entityId))
  const c = q.data
  if (q.isError && !c) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
        Revaluation couldn't load.
        <Button
          variant="link"
          onClick={() => void q.refetch()}
          disabled={q.isFetching}
          className="h-auto min-h-11 p-0 text-[13px] md:min-h-8"
        >
          Try again
        </Button>
      </p>
    )
  }
  if (!c) return <Skeleton aria-hidden className="h-4 w-56 max-w-full" />
  const last = c.history[0]
  return (
    <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
      <span className="font-medium text-foreground">{c.companyName}</span> ·{' '}
      {last ? `last revalued ${fxDayText(last.on)}` : 'not revalued yet'}
    </p>
  )
}

function CompanyAction({ entityId }: { entityId: string }) {
  const c = useQuery(revaluationCompanyQuery(entityId)).data
  // The button's own room while it reads, so nothing moves when it lands.
  if (!c) return <Skeleton aria-hidden className="h-11 w-full rounded-md sm:h-9 sm:w-44" />
  const on = nextToRevalue(c)
  // Every month-end done: the latest run is there to read, so the words say open, not revalue.
  const done = on !== null && c.dates.find((d) => d.on === on)?.lastRun != null
  return (
    <Button asChild variant="outline" className={ACTION}>
      <Link
        to="/finance/accounting/revaluation"
        search={{ entity: entityId, ...(on && { on }) }}
        preload="intent"
      >
        {on && !done ? revalueAtText(on) : 'Open revaluation'}
      </Link>
    </Button>
  )
}

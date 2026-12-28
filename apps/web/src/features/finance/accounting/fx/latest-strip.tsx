import type { UseQueryResult } from '@tanstack/react-query'
import {
  addDays,
  type FxCurrency,
  type LatestRates,
  noRecentRateText,
  RATE_LOOKBACK_DAYS,
  weekChangeText,
} from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleAlertIcon, PlusIcon } from 'lucide-react'
import { FX_COPY, FX_ORDER, rateText, todayHeading } from './fx-words'

type Row = LatestRates['currencies'][number]

type Props = {
  query: Pick<UseQueryResult<LatestRates>, 'data' | 'isError' | 'isFetching' | 'refetch'>
  /** Add rate for a currency with no recent rate; null without Accounting create. */
  onAdd: ((currency: FxCurrency) => void) | null
}

const CURRENCIES = FX_ORDER

/**
 * The board's "Today" table (plan §7: "Vento uses" is this strip): what Vento Real Estate offers
 * today per currency, its source and date, and the change on a week ago. A currency with no rate
 * in the last 7 days says so in amber, with **Add USD rate**. Cards on phones.
 */
export function LatestStrip({ query, onAdd }: Props) {
  const data = query.data
  const rows = data
    ? CURRENCIES.map((c) => data.currencies.find((r) => r.currency === c)).filter(
        (r): r is Row => r !== undefined,
      )
    : null
  return (
    <section aria-labelledby="fx-today" className="overflow-hidden rounded-[10px] border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b px-4 py-3.5 sm:px-5">
        <h2 id="fx-today" className="font-heading font-semibold text-[15px]">
          {data ? todayHeading(data.today) : 'Today'}
        </h2>
        <span className="text-muted-foreground text-xs">{FX_COPY.offeredNote}</span>
      </div>
      {query.isError && !data ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm sm:px-5">
          <CircleAlertIcon aria-hidden className="size-4 text-muted-foreground" />
          <span className="text-muted-foreground">{FX_COPY.latestError}</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : (
        <ul
          aria-label="Rates offered today"
          className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0"
        >
          {rows
            ? rows.map((r) => (
                <Currency key={r.currency} r={r} today={data?.today ?? ''} onAdd={onAdd} />
              ))
            : CURRENCIES.map((c) => <CurrencySkeleton key={c} />)}
        </ul>
      )}
    </section>
  )
}

function Currency({ r, today, onAdd }: { r: Row; today: string; onAdd: Props['onAdd'] }) {
  const o = r.offered
  // A week-old rate still offered today is the same rate a week ago: no change to tell.
  const change = o && o.date > addDays(today, -7) ? r.changePercent : null
  const none = noRecentRateText(r.currency, RATE_LOOKBACK_DAYS).replace(`${r.currency} · `, '')
  // Phones: the currency beside its rate, one short row each; wider, a column each.
  return (
    <li className="grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-2 px-4 py-2.5 sm:px-5 md:flex md:min-h-[5.5rem] md:flex-col md:items-stretch md:gap-1 md:py-3.5">
      <span className="font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]">
        {r.currency}
      </span>
      {o ? (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold text-lg tabular-nums leading-tight">
            {rateText(o.rate)}
          </span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {o.label}
            {change !== null && <> · {weekChangeText(change)}</>}
          </span>
        </span>
      ) : (
        <span className="flex min-w-0 items-center justify-between gap-2 md:flex-col md:items-start">
          <span className="font-medium text-[13px] text-status-amber-fg">
            <span className="md:hidden">No rate, last {RATE_LOOKBACK_DAYS} days</span>
            <span className="max-md:hidden">{none}</span>
          </span>
          {onAdd && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onAdd(r.currency)}
              aria-label={`Add ${r.currency} rate`}
              className="shrink-0 max-md:h-11"
            >
              <PlusIcon aria-hidden />
              <span>
                Add<span className="max-md:hidden"> {r.currency} rate</span>
              </span>
            </Button>
          )}
        </span>
      )}
    </li>
  )
}

function CurrencySkeleton() {
  return (
    <li aria-hidden className="flex min-h-[5.5rem] flex-col gap-2 px-4 py-3.5 sm:px-5">
      <Skeleton className="h-3 w-8" />
      <Skeleton className="h-5 w-28" />
      <Skeleton className="h-3 w-40" />
    </li>
  )
}

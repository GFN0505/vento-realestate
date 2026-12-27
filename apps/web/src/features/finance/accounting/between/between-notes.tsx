import { Link } from '@tanstack/react-router'
import { type Between, betweenNotStartedText, hiddenPairsText } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canEditBooks } from '../accounting-nav'
import { amountText, BETWEEN_COPY } from './between-words'

const SOURCE = {
  opening_balance: 'Came in with the opening balances',
  posted: 'Posted without naming the other company',
} as const

/**
 * What the pairs leave out (plan §7): balances on the intercompany accounts that name no company,
 * one intro line then a row each (account and company, where it came from, the figure), and
 * companies whose books haven't started, with **Start the books** for Accounting edit.
 */
export function BetweenNotes({ data }: { data: Between }) {
  const canStart = canEditBooks(useEffectiveAccess())
  return (
    <>
      {data.untagged.length > 0 && (
        <section aria-labelledby="between-untagged" className="flex flex-col gap-2">
          <h2 id="between-untagged" className="font-heading font-semibold text-[15px]">
            {BETWEEN_COPY.untaggedTitle}
          </h2>
          <p className="text-[13px] text-muted-foreground">{BETWEEN_COPY.untaggedIntro}</p>
          <ul className="flex flex-col divide-y rounded-lg border border-status-amber-border bg-status-amber-bg text-[13px]">
            {data.untagged.map((u) => (
              <li
                key={`${u.entityId}-${u.accountName}-${u.source}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-3 sm:px-5"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {u.accountName} · {u.name}
                  <span className="block text-muted-foreground text-xs">{SOURCE[u.source]}</span>
                </span>
                <span className="self-center text-right font-medium tabular-nums">
                  {amountText(u.amount)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.notStarted.length > 0 && (
        <section aria-labelledby="between-not-started" className="flex flex-col gap-1.5">
          <h2 id="between-not-started" className="font-heading font-semibold text-[15px]">
            {BETWEEN_COPY.notStartedTitle}
          </h2>
          <ul className="flex flex-col gap-1 text-[13px] text-muted-foreground">
            {data.notStarted.map((c) => (
              <li key={c.entityId} className="flex flex-wrap items-center gap-x-2">
                {betweenNotStartedText(c.name)}
                {canStart && (
                  <Link
                    to="/finance/accounting/books"
                    search={{ entity: c.entityId }}
                    preload="intent"
                    className="inline-flex min-h-11 items-center rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
                  >
                    {BETWEEN_COPY.startBooks}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.hiddenPairs > 0 && (
        <p className="text-[13px] text-muted-foreground">{hiddenPairsText(data.hiddenPairs)}</p>
      )}
    </>
  )
}

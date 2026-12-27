import type { UseQueryResult } from '@tanstack/react-query'
import type { CloseChecklist as Checklist, CloseCheck } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronRightIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { CheckRow } from './check-row'
import { orderedChecks } from './check-words'
import { focusFirst } from './close-focus'
import { CLOSE_COPY } from './close-words'
import { doneItemsText } from './lock-words'

/**
 * The close checklist (board PeriodClose "Checklist"): one row per registered check, open ones
 * first. Items whose source isn't built yet aren't listed (plan §5), so the count is of these.
 */
export function CloseChecklist({ query }: { query: UseQueryResult<Checklist> }) {
  const data = query.data
  return (
    <section
      aria-labelledby="close-checklist"
      className="overflow-hidden rounded-[12px] border bg-card"
    >
      <h2
        id="close-checklist"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        {CLOSE_COPY.checklist}
      </h2>
      {query.isError && !data ? (
        <div className="p-4 sm:p-5">
          <LoadError
            message={CLOSE_COPY.checklistError}
            onRetry={() => {
              // Back to the month once it's read again, not left on a button that goes away.
              void query.refetch().then(() => focusFirst('month'))
            }}
            retrying={query.isFetching}
          />
        </div>
      ) : !data ? (
        <ChecklistSkeleton />
      ) : (
        <Items items={data.items} busy={query.isFetching} />
      )}
    </section>
  )
}

/** Open and uncheckable items, then the done ones folded into "5 done" (opened, they keep links). */
function Items({ items, busy }: { items: readonly CloseCheck[]; busy: boolean }) {
  const ordered = orderedChecks(items)
  const done = ordered.filter((c) => c.state === 'done')
  const rest = ordered.filter((c) => c.state !== 'done')
  return (
    <div aria-busy={busy || undefined}>
      {rest.length > 0 && (
        <ul aria-label={CLOSE_COPY.checklist} className="divide-y">
          {rest.map((c) => (
            <CheckRow key={c.key} check={c} />
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <details className={cn('group', rest.length > 0 && 'border-t')} open={rest.length === 0}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 font-medium text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 sm:px-5 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              aria-hidden
              className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
            />
            {doneItemsText(done.length)}
          </summary>
          <ul
            aria-label={rest.length === 0 ? CLOSE_COPY.checklist : doneItemsText(done.length)}
            className="divide-y border-t"
          >
            {done.map((c) => (
              <CheckRow key={c.key} check={c} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

/** Rows at their own height: an icon, a title and a line. */
export function ChecklistSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-hidden className="divide-y">
      {Array.from({ length: rows }, (_, i) => `s${i}`).map((k) => (
        <div key={k} className="flex gap-3 px-4 py-3.5 sm:px-5">
          <Skeleton className="size-[18px] rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-48 max-w-full" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

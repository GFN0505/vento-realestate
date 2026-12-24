import type { RequestRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronRightIcon, LoaderCircleIcon } from 'lucide-react'
import { neededByText, requestState, requestSummary } from './procurement-words'

/**
 * Requests (plan §9, Purchases tab): open first, by needed-by. "MR-0012 · 2,000 bag cement" and
 * "Needed by 5 Dec · Halima Yusuf", with "Waiting for a PO" or "On PO-0007". A row opens the
 * request's sheet; the needed-by date is rose once past while it still waits.
 */
export function RequestsCard({
  rows,
  total,
  today,
  onOpen,
  onMore,
  loadingMore,
}: {
  rows: readonly RequestRow[]
  total: number
  today: string
  onOpen: (id: string) => void
  /** Ten more, while there are more (up to 100 on the tab). */
  onMore: (() => void) | null
  loadingMore: boolean
}) {
  return (
    <section
      aria-labelledby="requests-title"
      className="flex flex-col rounded-[10px] border bg-card"
    >
      <h2
        id="requests-title"
        className="flex items-baseline justify-between gap-3 border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Requests
        {total > rows.length && (
          <span className="font-normal font-sans text-muted-foreground text-xs">
            Latest {rows.length} of {total}
          </span>
        )}
      </h2>
      {rows.length === 0 ? (
        <p className="px-4 py-4 text-[13px] text-muted-foreground sm:px-5">
          No requests yet. Site staff ask for materials here; whoever orders turns them into POs.
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((r) => {
            const state = requestState(r)
            const late = r.status === 'open' && r.neededBy < today
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onOpen(r.id)}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-medium text-[13px]">
                      <span className="font-semibold">{r.reference}</span> · {requestSummary(r)}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      <span className={cn(late && 'font-semibold text-status-rose-fg')}>
                        {neededByText(r.neededBy, today)}
                      </span>
                      {' · '}
                      {r.requestedBy.name}
                      {r.area && ` · ${r.area.name}`}
                    </span>
                  </span>
                  <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                  <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {onMore && total > rows.length && (
        <div className="border-t px-4 py-2 sm:px-5">
          <Button
            variant="ghost"
            size="sm"
            onClick={onMore}
            disabled={loadingMore}
            aria-busy={loadingMore || undefined}
            className="-ml-2 max-md:h-11"
          >
            {loadingMore && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Show more
          </Button>
        </div>
      )}
    </section>
  )
}

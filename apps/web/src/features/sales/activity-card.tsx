import type { Currency, SalesTimelineEvent } from '@vento/shared'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { TimelineItem } from '@/components/timeline-item'
import { changeText, whenText } from '@/features/audit-log/audit-words'
import { tidyChanges } from './activity-changes'

type Page<E> = { items: E[]; total: number }

/** What the card reads of its query: a page query, or an infinite one flattened (Show more). */
type ActivityQuery<E> = { data: Page<E> | undefined; isError: boolean; refetch: () => unknown }

/** A record's own words for an event, where the audit's generic `what` says too little. */
export type ActivityLine = {
  title: string
  /** A plain sentence under the title (an expiry's note). */
  note?: string | null
  /** A control under the item, e.g. **Ask again**. */
  action?: ReactNode
  /** Who to name when the audit's actor isn't the person who did it (an approval's approver). */
  by?: string
}

type Props<E extends SalesTimelineEvent> = {
  /** The heading's id, unique on the page. */
  id: string
  query: ActivityQuery<E>
  /** Pages (unit, contact) or **Show more** (a sale): one of the two. */
  pages?: { page: number; pageSize: number; onPage: (page: number) => void }
  more?: { onMore: () => void; loading: boolean; failed: boolean; hasMore: boolean }
  lineOf?: (event: E) => ActivityLine
  /** The record's currency, for amounts in the before → after lines (default naira). */
  currency?: Currency
}

/**
 * A record's activity from the audit trail (boards UnitDetail, ContactProfile, SubscriptionDetail):
 * what, who, when, before → after. Shared by the unit page, the contact profile and the sale.
 */
export function ActivityCard<E extends SalesTimelineEvent>({
  id,
  query,
  pages,
  more,
  lineOf,
  currency = 'NGN',
}: Props<E>) {
  const data = query.data
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:p-5"
    >
      {/* Focusable from script only, so a landing can announce where it went; below the sticky
          top bar when an Ask link lands here (`useActivityLanding`). */}
      <h2
        id={id}
        tabIndex={-1}
        className="scroll-mt-[calc(var(--topbar-height)+1rem)] w-fit rounded-sm font-heading font-semibold text-[15px] outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        Activity
      </h2>
      {query.isError && !data ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            Activity couldn't load. Check your connection and try again.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-3">
          <Skeleton className="h-3.5 w-4/5" />
          <Skeleton className="h-3.5 w-2/3" />
        </div>
      ) : data.items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">Nothing has happened yet.</p>
      ) : (
        <>
          <ol aria-label="Activity" className="flex flex-col">
            {data.items.map((event, i) => (
              <ActivityItem
                key={event.id}
                event={event}
                line={lineOf?.(event) ?? { title: event.what }}
                last={i === data.items.length - 1}
                currency={currency}
              />
            ))}
          </ol>
          {pages && (
            <TeamPagination
              page={pages.page}
              pageSize={pages.pageSize}
              total={data.total}
              onPage={pages.onPage}
            />
          )}
          {more?.hasMore && <ShowMore {...more} />}
        </>
      )}
    </section>
  )
}

function ActivityItem({
  event,
  line,
  last,
  currency,
}: {
  event: SalesTimelineEvent
  line: ActivityLine
  last: boolean
  currency: Currency
}) {
  const when = whenText(event.at)
  const changes = tidyChanges(event.changes, currency)
  const by = line.by ?? event.actor.name
  return (
    <TimelineItem
      mark="event"
      title={line.title}
      meta={when}
      last={last}
      spoken={[
        `${line.title}, by ${by}, ${when}`,
        ...(line.note ? [line.note] : []),
        ...changes.map(changeText),
      ].join('. ')}
      action={line.action}
      detail={
        <span className="flex flex-col gap-1">
          {line.note && <span className="text-foreground">{line.note}</span>}
          {changes.length > 0 && (
            <span className="flex flex-col gap-0.5 rounded-md bg-muted/60 px-2 py-1.5 text-xs tabular-nums">
              {changes.map((c) => (
                <span key={c.label} className="wrap-anywhere">
                  <span className="text-muted-foreground">{c.label}: </span>
                  {c.before !== null && (
                    <span className="text-muted-foreground">{c.before} → </span>
                  )}
                  <b className="font-semibold text-foreground">{c.after ?? '—'}</b>
                </span>
              ))}
            </span>
          )}
          <span className="text-xs">{by}</span>
        </span>
      }
    />
  )
}

function ShowMore({ onMore, loading, failed }: NonNullable<Props<SalesTimelineEvent>['more']>) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button
        variant="ghost"
        size="sm"
        onClick={onMore}
        disabled={loading}
        aria-busy={loading || undefined}
        className="-ml-2 w-fit max-md:h-11"
      >
        {loading && (
          <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
        )}
        {failed ? 'Try again' : 'Show more'}
      </Button>
      <span aria-live="polite" className="text-muted-foreground text-xs">
        {failed ? "More activity couldn't load." : ''}
      </span>
    </div>
  )
}

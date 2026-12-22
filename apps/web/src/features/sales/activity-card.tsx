import type { UseQueryResult } from '@tanstack/react-query'
import type { SalesTimelineEvent } from '@vento/shared'
import { TimelineItem } from '@/components/timeline-item'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { changeText, whenText } from '@/features/audit-log/audit-words'
import { TeamPagination } from '@/features/team/team-pagination'
import { tidyChanges } from './activity-changes'

type Page = { items: SalesTimelineEvent[]; total: number }

type Props = {
  /** The heading's id, unique on the page. */
  id: string
  query: UseQueryResult<Page>
  page: number
  pageSize: number
  onPage: (page: number) => void
}

/**
 * A record's activity from the audit trail (boards UnitDetail, ContactProfile): what, who, when,
 * before → after. Shared by the unit page and the contact profile.
 */
export function ActivityCard({ id, query, page, pageSize, onPage }: Props) {
  const data = query.data
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:p-5"
    >
      <h2 id={id} className="font-heading font-semibold text-[15px]">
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
            {data.items.map((event, i) => {
              const when = whenText(event.at)
              const changes = tidyChanges(event.changes)
              return (
                <TimelineItem
                  key={event.id}
                  mark="event"
                  title={event.what}
                  meta={when}
                  last={i === data.items.length - 1}
                  spoken={[
                    `${event.what}, by ${event.actor.name}, ${when}`,
                    ...changes.map(changeText),
                  ].join('. ')}
                  detail={
                    <span className="flex flex-col gap-1">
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
                      <span className="text-xs">{event.actor.name}</span>
                    </span>
                  }
                />
              )
            })}
          </ol>
          <TeamPagination page={page} pageSize={pageSize} total={data.total} onPage={onPage} />
        </>
      )}
    </section>
  )
}

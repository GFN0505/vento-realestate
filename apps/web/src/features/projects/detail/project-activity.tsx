import { useQuery } from '@tanstack/react-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { TimelineItem, type TimelineMark } from '@/components/timeline-item'
import { changeText, whenText } from '@/features/audit-log/audit-words'
import { useActivityLanding } from '@/features/sales/use-activity-landing'
import { ACTIVITY_PAGE_SIZE, projectActivityQuery } from '../projects-queries'

type Event = NonNullable<ReturnType<typeof useActivity>['data']>['items'][number]

const useActivity = (id: string, page: number) => useQuery(projectActivityQuery(id, page))

/** Created and done read as progress; archived and reopened as endings. */
function markOf(event: Event): TimelineMark {
  if (
    event.action === 'projects.project.archived' ||
    event.action === 'projects.milestone.undone'
  ) {
    return 'rejected'
  }
  if (event.action === 'projects.project.created' || event.action === 'projects.milestone.done') {
    return 'done'
  }
  return 'event'
}

/**
 * The project's activity, read from the audit trail: what happened, who, when, and field by
 * field what changed (board ProjectDetail's Activity column). Newest first, 25 a page.
 */
export function ProjectActivity({
  projectId,
  page,
  onPage,
  landingId,
}: {
  projectId: string
  page: number
  onPage: (page: number) => void
  /** What an Ask link (`?activity=1`) lands on: the column's heading, or the Activity tab. */
  landingId: string
}) {
  const activity = useActivity(projectId, page)
  const data = activity.data
  useActivityLanding(landingId, data !== undefined || activity.isError)
  if (activity.isError && !data) {
    return (
      <div className="flex flex-col items-start gap-2 py-2">
        <p role="alert" className="text-[13px] text-muted-foreground">
          Activity couldn't load. Check your connection and try again.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void activity.refetch()}
          disabled={activity.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div aria-hidden className="flex flex-col gap-4 py-1">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="size-5 shrink-0 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-4/5" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    )
  }
  if (data.items.length === 0) {
    return <p className="py-2 text-[13px] text-muted-foreground">Nothing has happened yet.</p>
  }
  return (
    <div
      aria-busy={activity.isFetching || undefined}
      className={cn('flex flex-col gap-4', activity.isPlaceholderData && 'opacity-60')}
    >
      <ol aria-label="Activity" className="flex flex-col">
        {data.items.map((event, i) => {
          const when = whenText(event.at)
          return (
            <TimelineItem
              key={event.id}
              mark={markOf(event)}
              title={event.what}
              meta={when}
              last={i === data.items.length - 1}
              spoken={[
                `${event.what}, by ${event.actor.name}, ${when}`,
                ...event.changes.map(changeText),
              ].join('. ')}
              detail={
                <span className="flex flex-col gap-1">
                  {event.changes.length > 0 && (
                    <span className="flex flex-col gap-0.5 rounded-md bg-muted/60 px-2 py-1.5 text-xs tabular-nums">
                      {event.changes.map((c) => (
                        <span key={c.label} className="wrap-anywhere">
                          <span className="text-muted-foreground">{c.label}: </span>
                          {c.before !== null && (
                            <>
                              <span className="text-muted-foreground">{c.before}</span> →{' '}
                            </>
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
      <TeamPagination
        page={page}
        pageSize={ACTIVITY_PAGE_SIZE}
        total={data.total}
        onPage={onPage}
      />
    </div>
  )
}

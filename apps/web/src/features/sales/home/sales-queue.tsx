import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { salesHomeQuery } from '../units/units-queries'
import { applicationQueueRows, SALES_QUEUE_COPY } from './sales-home-words'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/**
 * The Sales queue (spec "Role homes", item 4; slice 4 plan §7): applications waiting for review
 * in the top bar's company and project, oldest first, five at most, with **Show all** to the To
 * review list. Each row's **Review** opens it. Later slices add their own items here.
 */
export function SalesQueue() {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(salesHomeQuery(entityId, projectId))
  const data = home.data
  if (home.isError && !data) {
    return (
      <section
        aria-label={SALES_QUEUE_COPY.title}
        className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 sm:p-5"
      >
        <h2 className="font-heading font-semibold text-[15px]">{SALES_QUEUE_COPY.title}</h2>
        <p role="alert" className="text-[13px] text-muted-foreground">
          {SALES_QUEUE_COPY.loadError}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void home.refetch()}
          disabled={home.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </section>
    )
  }
  if (!data) return <HomeQueueSkeleton aside={SALES_QUEUE_COPY.oldestFirst} />
  const queued = data.queue.applications
  const total = queued.length + data.queue.more
  return (
    <HomeQueue
      items={applicationQueueRows(queued)}
      empty={SALES_QUEUE_COPY.empty}
      aside={
        data.queue.more > 0 ? (
          <Link
            to="/sales/applications/{-$applicationId}"
            params={{ applicationId: undefined }}
            search={(prev) => ({ entity: prev.entity, project: prev.project, chip: 'to_review' })}
            preload="intent"
            className={link}
          >
            {SALES_QUEUE_COPY.showAll(total)}
          </Link>
        ) : (
          SALES_QUEUE_COPY.oldestFirst
        )
      }
      renderLink={(row, props) => (
        <Link
          to="/sales/applications/{-$applicationId}"
          params={{ applicationId: row.id }}
          search={(prev) => ({ entity: prev.entity, project: prev.project })}
          preload="intent"
          {...props}
        />
      )}
    />
  )
}

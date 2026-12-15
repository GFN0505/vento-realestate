import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { SalesHome } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { can } from '@/lib/permissions'
import { salesHomeQuery } from '../units/units-queries'
import {
  type AllocationQueueRow,
  type ApplicationQueueRow,
  allocationQueueRows,
  applicationQueueRows,
  type PromiseQueueRow,
  promiseQueueRows,
  type QueueParts,
  queueEmpty,
  SALES_QUEUE_COPY,
} from './sales-home-words'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

type Row = ApplicationQueueRow | AllocationQueueRow | PromiseQueueRow

/**
 * The Sales queue (spec "Role homes", items 4, 6 and 7): buyers who promised to pay today and are
 * still overdue (slice 7, due today, so first), applications waiting for review, oldest first,
 * then sales ready for allocation, oldest activation first (slice 6), five of each at most, in
 * the top bar's company and project. **Review** opens an application; **Issue allocation
 * letter** opens the subscription on its confirm (`?allocate=1`). **Show all** goes to the list.
 */
export function SalesQueue() {
  const { entityId, projectId } = useHomeFilter()
  const access = useEffectiveAccess()
  const home = useQuery(salesHomeQuery(entityId, projectId))
  const data = home.data
  const parts: QueueParts = {
    applications: access.features.has('sales.applications'),
    allocations: can(access.permissions, 'sales', 'edit'),
  }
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
  const rows: Row[] = [
    ...promiseQueueRows(data.queue.promises),
    ...applicationQueueRows(data.queue.applications),
    ...allocationQueueRows(data.queue.allocations),
  ]
  return (
    <HomeQueue
      items={rows}
      actionAlways
      empty={queueEmpty(parts)}
      aside={<ShowAll queue={data.queue} />}
      renderLink={(row, props) =>
        row.key.startsWith('promise-') && 'subscriptionId' in row ? (
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: row.subscriptionId }}
            search={(prev) => ({ entity: prev.entity, project: prev.project })}
            preload="intent"
            {...props}
          />
        ) : 'subscriptionId' in row ? (
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: row.subscriptionId }}
            search={(prev) => ({ entity: prev.entity, project: prev.project, allocate: 1 })}
            preload="intent"
            {...props}
          />
        ) : (
          <Link
            to="/sales/applications/{-$applicationId}"
            params={{ applicationId: row.id }}
            search={(prev) => ({ entity: prev.entity, project: prev.project })}
            preload="intent"
            {...props}
          />
        )
      }
    />
  )
}

/** "Show all 8" to the list beyond five; both lists named when both have more. */
function ShowAll({ queue }: { queue: SalesHome['queue'] }) {
  const applications = queue.applications.length + queue.more
  const allocations = queue.allocations.length + queue.allocationsMore
  const both = queue.more > 0 && queue.allocationsMore > 0
  if (!queue.more && !queue.allocationsMore && !queue.promisesMore) {
    return SALES_QUEUE_COPY.oldestFirst
  }
  return (
    <span className="flex flex-wrap gap-x-3">
      {queue.promisesMore > 0 && (
        <Link
          to="/sales/overdue"
          search={(prev) => ({ entity: prev.entity, project: prev.project })}
          preload="intent"
          className={link}
        >
          {SALES_QUEUE_COPY.allPromised(queue.promises.length + queue.promisesMore)}
        </Link>
      )}
      {queue.more > 0 && (
        <Link
          to="/sales/applications/{-$applicationId}"
          params={{ applicationId: undefined }}
          search={(prev) => ({ entity: prev.entity, project: prev.project, chip: 'to_review' })}
          preload="intent"
          className={link}
        >
          {both
            ? SALES_QUEUE_COPY.showAllApplications(applications)
            : SALES_QUEUE_COPY.showAll(applications)}
        </Link>
      )}
      {queue.allocationsMore > 0 && (
        <Link
          to="/sales/subscriptions/{-$subscriptionId}"
          params={{ subscriptionId: undefined }}
          search={(prev) => ({
            entity: prev.entity,
            project: prev.project,
            status: 'ready_to_allocate',
          })}
          preload="intent"
          className={link}
        >
          {both
            ? SALES_QUEUE_COPY.showAllReady(allocations)
            : SALES_QUEUE_COPY.showAll(allocations)}
        </Link>
      )}
    </span>
  )
}

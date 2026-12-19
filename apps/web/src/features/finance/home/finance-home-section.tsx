import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { financeHomeQuery } from './finance-home-queries'
import { FINANCE_QUEUE_COPY, refundQueueRows } from './finance-home-words'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/**
 * The Finance home's queue (Sales slice 7, question 12): refunds with something left to pay,
 * oldest first, five at most, in the top bar's company and project. **Record refund payment**
 * opens the sale on its sheet (`?sheet=record-refund`); **Show all N** opens the Subscriptions
 * list on its *Refund due* chip. Finance's other queue items come with their slices.
 */
export function FinanceHomeSection() {
  const { entityId, projectId } = useHomeFilter()
  const home = useQuery(financeHomeQuery(entityId, projectId))
  const data = home.data
  if (home.isError && !data) {
    return (
      <section
        aria-label={FINANCE_QUEUE_COPY.title}
        className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 sm:p-5"
      >
        <h2 className="font-heading font-semibold text-[15px]">{FINANCE_QUEUE_COPY.title}</h2>
        <p role="alert" className="text-[13px] text-muted-foreground">
          {FINANCE_QUEUE_COPY.loadError}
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
  if (!data) return <HomeQueueSkeleton aside={FINANCE_QUEUE_COPY.oldestFirst} />
  const all = data.refundsDue.length + data.refundsDueMore
  return (
    <HomeQueue
      items={refundQueueRows(data.refundsDue)}
      actionAlways
      empty={FINANCE_QUEUE_COPY.empty}
      aside={
        data.refundsDueMore > 0 ? (
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: undefined }}
            search={(prev) => ({
              entity: prev.entity,
              project: prev.project,
              status: 'refund_due',
            })}
            preload="intent"
            className={link}
          >
            {FINANCE_QUEUE_COPY.showAll(all)}
          </Link>
        ) : (
          FINANCE_QUEUE_COPY.oldestFirst
        )
      }
      renderLink={(row, props) => (
        <Link
          to="/sales/subscriptions/{-$subscriptionId}"
          params={{ subscriptionId: row.subscriptionId }}
          search={(prev) => ({
            entity: prev.entity,
            project: prev.project,
            sheet: 'record-refund',
          })}
          preload="intent"
          {...props}
        />
      )}
    />
  )
}

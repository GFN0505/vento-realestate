import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { FinanceHome } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { useHomeFilter } from '@/features/projects/home/use-home-filter'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { periodToken } from '../taxes/taxes-search'
import { financeHomeQuery } from './finance-home-queries'
import { FINANCE_QUEUE_COPY, financeQueueRows } from './finance-home-words'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/**
 * The Finance home's queue (Sales slice 7, question 12; Finance slices 9 and 10): refunds with
 * something left to pay, and bills and WHT due within the week or overdue, by date, five of each
 * at most, in the top bar's company and project, after Paystack money waiting in Unmatched money
 * in (slice 12, **Review payments**). **Record refund payment** opens the sale on its
 * sheet; **Pay** the bill on Record payment (`?sheet=pay`); **Record remittance** Taxes on its
 * sheet. **Show all N** opens each list.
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
  if (!data) return <HomeQueueSkeleton aside={FINANCE_QUEUE_COPY.dueFirst} />
  const bills = data.billsDue !== undefined
  const empty =
    data.whtDue !== undefined
      ? FINANCE_QUEUE_COPY.emptyWithTaxes
      : bills
        ? FINANCE_QUEUE_COPY.emptyWithBills
        : FINANCE_QUEUE_COPY.empty
  return (
    <HomeQueue
      items={financeQueueRows(data)}
      actionAlways
      empty={empty}
      aside={<QueueAside data={data} />}
      renderLink={(row, props) =>
        row.kind === 'transfers' ? (
          <Link
            to="/finance/transfers-to-check"
            search={(prev) => ({ entity: prev.entity })}
            preload="intent"
            {...props}
          />
        ) : row.kind === 'paid-twice' ? (
          <Link
            to="/finance/receipts/{-$receiptId}"
            params={{ receiptId: undefined }}
            search={(prev) => ({ entity: prev.entity, sheet: 'paid-twice' })}
            preload="intent"
            {...props}
          />
        ) : row.kind === 'unmatched' ? (
          <Link
            to="/finance/unmatched"
            search={(prev) => ({ entity: prev.entity, source: row.source })}
            preload="intent"
            {...props}
          />
        ) : row.kind === 'wht' ? (
          <Link
            to="/finance/taxes"
            search={(prev) => ({
              entity: prev.entity,
              month: row.row.key.month,
              sheet: 'remit',
              period: periodToken(row.row.key),
            })}
            preload="intent"
            {...props}
          />
        ) : row.kind === 'bill' ? (
          <Link
            to="/finance/bills/{-$billId}"
            params={{ billId: row.billId }}
            search={(prev) => ({ entity: prev.entity, sheet: 'pay' })}
            preload="intent"
            {...props}
          />
        ) : (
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
        )
      }
    />
  )
}

/** "Sorted by due date", or the lists with more than the queue shows. */
function QueueAside({ data }: { data: FinanceHome }) {
  const refundsMore = data.refundsDueMore > 0
  const billsMore = (data.billsDueMore ?? 0) > 0
  const taxesMore = (data.whtDueMore ?? 0) > 0
  if (!refundsMore && !billsMore && !taxesMore) {
    return data.billsDue === undefined
      ? FINANCE_QUEUE_COPY.oldestFirst
      : FINANCE_QUEUE_COPY.dueFirst
  }
  return (
    <span className="flex flex-wrap gap-x-3">
      {refundsMore && (
        <Link
          to="/sales/subscriptions/{-$subscriptionId}"
          params={{ subscriptionId: undefined }}
          search={(prev) => ({ entity: prev.entity, project: prev.project, status: 'refund_due' })}
          preload="intent"
          className={link}
        >
          {/* Beside bills, the link says which list it opens. */}
          {(data.billsDue === undefined
            ? FINANCE_QUEUE_COPY.showAll
            : FINANCE_QUEUE_COPY.allRefunds)(data.refundsDue.length + data.refundsDueMore)}
        </Link>
      )}
      {billsMore && (
        <Link
          to="/finance/bills/{-$billId}"
          params={{ billId: undefined }}
          search={(prev) => ({ entity: prev.entity })}
          preload="intent"
          className={link}
        >
          {FINANCE_QUEUE_COPY.allBills((data.billsDue?.length ?? 0) + (data.billsDueMore ?? 0))}
        </Link>
      )}
      {taxesMore && (
        <Link
          to="/finance/taxes"
          search={(prev) => ({ entity: prev.entity })}
          preload="intent"
          className={link}
        >
          {FINANCE_QUEUE_COPY.allTaxes}
        </Link>
      )}
    </span>
  )
}

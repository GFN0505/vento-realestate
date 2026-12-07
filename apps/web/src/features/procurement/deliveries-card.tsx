import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { orpc } from '@/lib/orpc'
import { DeliveryRowContent, deliveryRow } from './delivery-row'

const LATEST = 5

/**
 * *Deliveries* on the Purchases tab (plan §9): the project's latest goods received, each opening
 * its sheet on the PO's page. Nothing shows until something has been received; a failure stays
 * quiet (the POs above link to every delivery too).
 */
export function DeliveriesCard({ projectId }: { projectId: string }) {
  const list = useQuery(
    orpc.projects.goods.list.queryOptions({
      input: { projectId, page: 1, pageSize: LATEST },
      staleTime: 30_000,
      retry: 1,
      placeholderData: keepPreviousData,
    }),
  )
  const data = list.data
  if (!data || data.total === 0) return null
  return (
    <section
      aria-labelledby="deliveries-title"
      className="flex flex-col rounded-[10px] border bg-card"
    >
      <div className="flex items-baseline justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <h2 id="deliveries-title" className="font-heading font-semibold text-[15px]">
          Deliveries
        </h2>
        {data.total > data.items.length && (
          <span className="text-muted-foreground text-xs tabular-nums">
            Latest {data.items.length} of {data.total}
          </span>
        )}
      </div>
      <ul className="flex flex-col divide-y">
        {data.items.map((r) => (
          <li key={r.id}>
            <Link
              to="/purchase-orders/$poId"
              params={{ poId: r.po.id }}
              search={{ grn: r.id }}
              preload="intent"
              className={deliveryRow}
            >
              <DeliveryRowContent receipt={r} withPo />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

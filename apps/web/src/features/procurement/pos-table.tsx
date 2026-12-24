import { Link } from '@tanstack/react-router'
import type { PoRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { naira } from '@/features/projects/costs/money-words'
import { DeliverBy } from './deliver-by'
import { poLinesSummary, poStatus, receivedText } from './procurement-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 py-2 align-middle first:pl-5 last:pr-5'
const sub = 'block truncate text-muted-foreground text-xs'

/**
 * Purchase orders across projects (pattern: the Vendors table and the Purchases tab's rows). From
 * 1280 px, five columns: PO (the project under it, when the viewer has more than one) · Vendor
 * (what it orders under it) · Total · Deliver by (while delivery is awaited; "10 days late"
 * under a late date) · Status (what has arrived under it). From 768 px to 1279 px, with or
 * without the sidebar, Deliver by moves under the total so the vendor keeps its room. The number
 * is a link (keyboard and preload) that covers the row, so a click anywhere opens the PO.
 */
export function PosTable({
  rows,
  today,
  showProject,
}: {
  rows: readonly PoRow[]
  today: string
  showProject: boolean
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Purchase orders</caption>
        <colgroup>
          <col className={showProject ? 'w-[28%] xl:w-[26%]' : 'w-32'} />
          <col />
          <col className="w-36" />
          <col className="hidden xl:table-column xl:w-36" />
          <col className="w-44" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              {showProject ? 'PO · Project' : 'PO'}
            </th>
            <th scope="col" className={th}>
              Vendor · Order
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Total
            </th>
            <th scope="col" className={cn(th, 'max-xl:hidden')}>
              Deliver by
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((po) => (
            <Row key={po.id} po={po} today={today} showProject={showProject} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Row({ po, today, showProject }: { po: PoRow; today: string; showProject: boolean }) {
  const status = poStatus(po)
  const received = po.status === 'draft' ? null : receivedText(po.received)
  const order = poLinesSummary(po)
  return (
    <tr className="relative transition-colors focus-within:bg-muted/50 hover:bg-muted/50">
      <td className={td}>
        <Link
          to="/purchase-orders/$poId"
          params={{ poId: po.id }}
          search={{ from: 'list' }}
          preload="intent"
          aria-label={`${po.reference}, ${po.vendor.name}`}
          className="whitespace-nowrap rounded-sm font-semibold tabular-nums outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {po.reference}
        </Link>
        {showProject && (
          <span className={sub} title={po.project.name}>
            {po.project.name}
          </span>
        )}
      </td>
      <td className={td}>
        <span className="block truncate" title={po.vendor.name}>
          {po.vendor.name}
        </span>
        <span className={sub} title={order}>
          {order}
        </span>
      </td>
      <td className={cn(td, 'text-right tabular-nums')}>
        <span className="block font-medium">{naira(po.total)}</span>
        <span className="block text-muted-foreground text-xs xl:hidden">
          <DeliverBy po={po} today={today} labelled stacked />
        </span>
      </td>
      <td className={cn(td, 'max-xl:hidden')}>
        <DeliverBy po={po} today={today} stacked />
      </td>
      <td className={td}>
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        {received && <span className={cn(sub, 'mt-1 tabular-nums')}>{received}</span>}
      </td>
    </tr>
  )
}

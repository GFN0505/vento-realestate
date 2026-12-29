import { Link } from '@tanstack/react-router'
import { type BillRow, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { BILL, Due, Left, linkSearch, totalClass, VoidWaiting } from './bills-row-parts'
import { billBadge } from './bills-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'

/**
 * Bills (list archetype; plan §7): Bill (with its company under All companies) · Vendor ·
 * Invoice · Due · Total (what's left under a part-paid one) · Status. To pay by due date, the other chips newest first; the whole row
 * opens the bill.
 */
export function BillsTable({
  rows,
  companies,
  pick = false,
}: {
  rows: readonly BillRow[]
  companies: boolean
  /** Picking a bill to pay (⌘K): its link opens Record payment. */
  pick?: boolean
}) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Bills</caption>
        <colgroup>
          <col className={companies ? 'w-48' : 'w-36'} />
          <col />
          <col className="hidden w-[14%] lg:table-column" />
          <col className="w-36" />
          <col className="w-40" />
          <col className="w-40" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Bill
            </th>
            <th scope="col" className={th}>
              Vendor
            </th>
            <th scope="col" className={cn(th, 'max-lg:hidden')}>
              Invoice
            </th>
            <th scope="col" className={th}>
              Due
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Total
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => {
            const badge = billBadge(r.status)
            return (
              <tr key={r.id} className="relative transition-colors hover:bg-muted/50">
                <td className={td}>
                  <Link
                    to={BILL}
                    params={{ billId: r.id }}
                    search={linkSearch(r, pick)}
                    preload="intent"
                    className="rounded-sm font-semibold tabular-nums outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {r.number}
                  </Link>
                  {companies && (
                    <span
                      className="block truncate text-muted-foreground text-xs"
                      title={r.companyName}
                    >
                      {r.companyName}
                    </span>
                  )}
                </td>
                <td className={td}>
                  <span className="block truncate font-medium" title={r.vendor.name}>
                    {r.vendor.name}
                  </span>
                  <span className="block truncate text-muted-foreground text-xs tabular-nums">
                    {r.purchaseOrder ?? 'No PO'}
                    <span className="lg:hidden"> · {r.invoiceNumber}</span>
                  </span>
                </td>
                <td className={cn(td, 'max-lg:hidden')}>
                  <span className="block truncate tabular-nums" title={r.invoiceNumber}>
                    {r.invoiceNumber}
                  </span>
                </td>
                <td className={td}>
                  <Due row={r} />
                </td>
                <td className={cn(td, 'text-right')}>
                  <span className={cn('block truncate', totalClass(r))}>
                    {moneyText(r.total, 'NGN')}
                  </span>
                  <Left row={r} />
                </td>
                <td className={td}>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                  {r.waitingFor && (
                    <span className="mt-1 block truncate text-muted-foreground text-xs">
                      {r.waitingFor}
                    </span>
                  )}
                  {r.voidWaiting && <VoidWaiting />}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

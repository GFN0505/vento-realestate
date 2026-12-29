import { Link } from '@tanstack/react-router'
import { type BillRow, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { BILLS_COPY, billBadge } from './bills-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'

const BILL = '/finance/bills/{-$billId}' as const
const keepCompany = (prev: unknown) => ({ entity: (prev as { entity?: string }).entity })

/**
 * Under the Due heading: the date, or "Today" / "12 days overdue" for a bill still to pay (the
 * row's words, from the server's Lagos today). Overdue in rose with its words, never colour alone.
 */
function Due({ row, words = false }: { row: BillRow; words?: boolean }) {
  const open = row.status === 'approved' || row.status === 'part_paid'
  const today = open && !row.overdue && row.dueDate === todayInLagos()
  // Cards have no heading, so they keep the full words ("Due 9 Jan 2027").
  const text =
    words || (open && row.overdue) ? row.dueWords : today ? 'Today' : formatDate(row.dueDate)
  return (
    <span
      className={cn(
        'tabular-nums',
        open && row.overdue && 'font-semibold text-status-rose-fg',
        !open && 'text-muted-foreground',
      )}
    >
      {text}
    </span>
  )
}

const totalClass = (row: BillRow) =>
  cn('font-medium tabular-nums', row.status === 'void' && 'text-muted-foreground line-through')

/**
 * Bills (list archetype; plan §7): Bill (with its company under All companies) · Vendor ·
 * Invoice · Due · Total · Status. To pay by due date, the other chips newest first; the whole row
 * opens the bill.
 */
export function BillsTable({ rows, companies }: { rows: readonly BillRow[]; companies: boolean }) {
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
                    search={keepCompany}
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

/** Under Approved: the bill's void waits for approval (decision 0082). */
function VoidWaiting() {
  return (
    <span className="mt-1 block truncate font-medium text-status-amber-fg text-xs">
      {BILLS_COPY.voidWaiting}
    </span>
  )
}

/** Phones: one card per bill (vendor and number, the total large, due words, the badge). */
export function BillsCards({ rows }: { rows: readonly BillRow[] }) {
  return (
    <ul aria-label="Bills" className="flex flex-col gap-2">
      {rows.map((r) => {
        const badge = billBadge(r.status)
        return (
          <li key={r.id}>
            <Link
              to={BILL}
              params={{ billId: r.id }}
              search={keepCompany}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold text-sm">{r.vendor.name}</span>
                  <span className="flex shrink-0 flex-col items-end">
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    {r.voidWaiting && <VoidWaiting />}
                  </span>
                </span>
                <span className={cn('text-base', totalClass(r))}>{moneyText(r.total, 'NGN')}</span>
                <span className="text-xs">
                  <Due row={r} words />
                  <span className="text-muted-foreground tabular-nums">
                    {' · '}
                    {r.number} · {r.invoiceNumber}
                  </span>
                </span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

import { Link } from '@tanstack/react-router'
import { moneyText, RECEIPT_METHOD_LABELS, type ReceiptRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { dayText, ngnBeside, receiptBadge } from '../finance-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'

const RECEIPT = '/finance/receipts/{-$receiptId}' as const

/**
 * Receipts (board Receipts): Date · Receipt · Buyer · Unit · Amount (its currency, the naira
 * muted) · Method · Status. Newest first; the whole row opens the receipt.
 */
export function ReceiptsTable({ rows }: { rows: readonly ReceiptRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Receipts</caption>
        <colgroup>
          <col className="w-32" />
          <col className="w-28" />
          <col />
          <col className="hidden w-[15%] lg:table-column" />
          <col className="w-[18%]" />
          <col className="hidden w-32 2xl:table-column" />
          <col className="w-40" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Date
            </th>
            <th scope="col" className={th}>
              Receipt
            </th>
            <th scope="col" className={th}>
              Buyer
            </th>
            <th scope="col" className={cn(th, 'max-lg:hidden')}>
              Unit
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
            <th scope="col" className={cn(th, 'max-2xl:hidden')}>
              Method
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => {
            const badge = receiptBadge(r.status)
            const ngn = ngnBeside(r.currency, r.amountNgn)
            const reversed = r.status === 'reversed'
            return (
              <tr key={r.id} className="relative transition-colors hover:bg-muted/50">
                <td className={cn(td, 'whitespace-nowrap tabular-nums')}>
                  {dayText(r.receivedOn)}
                </td>
                <td className={td}>
                  <Link
                    to={RECEIPT}
                    params={{ receiptId: r.id }}
                    search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
                    preload="intent"
                    className="rounded-sm font-semibold tabular-nums outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {r.number}
                  </Link>
                </td>
                <td className={td}>
                  <span className="block truncate font-medium" title={r.buyerName}>
                    {r.buyerName}
                  </span>
                  <span className="block truncate text-muted-foreground text-xs tabular-nums">
                    {r.subscriptionNumber}
                    <span className="lg:hidden"> · {r.unitNumber}</span>
                  </span>
                </td>
                <td className={cn(td, 'max-lg:hidden')}>
                  <span className="block truncate font-medium tabular-nums">{r.unitNumber}</span>
                  <span
                    className="block truncate text-muted-foreground text-xs"
                    title={r.projectName}
                  >
                    {r.projectName}
                  </span>
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>
                  <span
                    className={cn(
                      'block truncate font-medium',
                      reversed && 'text-muted-foreground line-through',
                    )}
                  >
                    {moneyText(r.amount, r.currency)}
                  </span>
                  {ngn && (
                    <span className="block truncate text-muted-foreground text-xs">{ngn}</span>
                  )}
                </td>
                <td className={cn(td, 'max-2xl:hidden')}>{RECEIPT_METHOD_LABELS[r.method]}</td>
                <td className={td}>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Phones: one card per receipt (number and status, then buyer and unit, amount and date). */
export function ReceiptsCards({ rows }: { rows: readonly ReceiptRow[] }) {
  return (
    <ul aria-label="Receipts" className="flex flex-col gap-2">
      {rows.map((r) => {
        const badge = receiptBadge(r.status)
        const reversed = r.status === 'reversed'
        return (
          <li key={r.id}>
            <Link
              to={RECEIPT}
              params={{ receiptId: r.id }}
              search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold text-sm tabular-nums">{r.number}</span>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </span>
                <span className="truncate text-[13px]">
                  {r.buyerName}
                  <span className="text-muted-foreground"> · {r.unitNumber}</span>
                </span>
                <span className="text-xs tabular-nums">
                  <span
                    className={cn('font-medium', reversed && 'text-muted-foreground line-through')}
                  >
                    {moneyText(r.amount, r.currency)}
                  </span>
                  <span className="text-muted-foreground">
                    {' · '}
                    {dayText(r.receivedOn)} · {RECEIPT_METHOD_LABELS[r.method]}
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

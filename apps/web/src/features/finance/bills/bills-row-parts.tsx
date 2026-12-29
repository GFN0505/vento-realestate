import { type BillRow, moneyText } from '@vento/shared'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { BILLS_COPY } from './bills-words'

/* What the Bills table and its phone cards share: the link, the Due words and the total's lines. */

export const BILL = '/finance/bills/{-$billId}' as const
const keepCompany = (prev: unknown) => ({ entity: (prev as { entity?: string }).entity })
/** From ⌘K's Record bill payment: a bill to pay opens on its sheet. */
const toPay = (prev: unknown) => ({ ...keepCompany(prev), sheet: 'pay' as const })
export const linkSearch = (row: BillRow, pick: boolean) =>
  pick && (row.status === 'approved' || row.status === 'part_paid') ? toPay : keepCompany

/**
 * Under the Due heading: the date, or "Today" / "12 days overdue" for a bill still to pay (the
 * row's words, from the server's Lagos today). Overdue in rose with its words, never colour alone.
 */
export function Due({ row, words = false }: { row: BillRow; words?: boolean }) {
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

export const totalClass = (row: BillRow) =>
  cn('font-medium tabular-nums', row.status === 'void' && 'text-muted-foreground line-through')

/** Under a part-paid bill's total: what's left ("₦13.4m left"), the exact figure on hover. */
export function Left({ row }: { row: BillRow }) {
  if (row.status !== 'part_paid') return null
  return (
    <span
      className="block truncate font-medium text-status-amber-fg text-xs tabular-nums"
      title={`${moneyText(row.outstanding, 'NGN')} left`}
    >
      <span aria-hidden>{BILLS_COPY.left(row.outstanding)}</span>
      {/* Screen readers get the exact figure, not the rounded one. */}
      <span className="sr-only">{moneyText(row.outstanding, 'NGN')} left</span>
    </span>
  )
}

/** Under Approved: the bill's void waits for approval (decision 0082). */
export function VoidWaiting() {
  return (
    <span className="mt-1 block truncate font-medium text-status-amber-fg text-xs">
      {BILLS_COPY.voidWaiting}
    </span>
  )
}

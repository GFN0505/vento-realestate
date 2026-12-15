import {
  type Currency,
  dueDateText,
  INSTALMENT_STATUS_LABELS,
  type InstalmentStatus,
  moneyText,
} from '@vento/shared'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useState } from 'react'
import { StatusBadge, type StatusTone } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { scheduleWindow } from './schedule-window'

/** One row: the plan step's preview (no status) or a stored schedule's (derived status). */
export type ScheduleTableRow = {
  key: string
  label: string
  dueOn: string
  amount: string
  currency: Currency
  /** "≈ ₦…" beside a foreign amount; null for naira. */
  amountNgn: string | null
  status?: InstalmentStatus
}

export const INSTALMENT_TONES: Record<InstalmentStatus, StatusTone> = {
  upcoming: 'slate',
  due: 'amber',
  partially_paid: 'amber',
  paid: 'emerald',
  overdue: 'rose',
  void: 'slate',
}

const th =
  'h-9 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-4 last:pr-4'
const td = 'h-11 px-3 align-middle first:pl-4 last:pr-4'

/**
 * The schedule (payments plan §8, board SubscriptionDetail): label, due date, amount (and the
 * naira under a foreign one, muted) and, once stored, its derived status. A table from 768 px,
 * one line per row on phones. A stored schedule opens at what matters: earlier paid rows fold
 * under **Show 3 paid rows**, every overdue row and the next due show, and long plans end with
 * **Show all 26 rows**.
 */
export function ScheduleTable({
  rows,
  caption,
  limit = 6,
}: {
  rows: readonly ScheduleTableRow[]
  caption: string
  limit?: number
}) {
  const [all, setAll] = useState(false)
  const [earlier, setEarlier] = useState(false)
  const win = scheduleWindow(rows, limit)
  const start = earlier ? 0 : win.start
  const shown = rows.slice(start, all ? rows.length : win.end)
  const withStatus = rows.some((r) => r.status)
  return (
    <div className="flex flex-col gap-2">
      {win.start > 0 && (
        // One toggle that says what it does now: Show while folded, Hide once open (design
        // review: the arrow and words disagreed, and the rows couldn't fold again).
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={earlier}
          onClick={() => setEarlier((on) => !on)}
          className="self-start max-md:h-11"
        >
          {earlier ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          {earlier ? 'Hide' : 'Show'} {win.start === 1 ? '1 paid row' : `${win.start} paid rows`}
        </Button>
      )}
      {shown.length > 0 && (
        <div className="overflow-hidden rounded-[10px] border">
          <table className="w-full text-[13px] max-md:hidden">
            <caption className="sr-only">{caption}</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <th scope="col" className={th}>
                  Payment
                </th>
                {/* Up to 1280 px the date sits under the label, so amounts never clip. */}
                <th scope="col" className={cn(th, 'max-xl:hidden')}>
                  Due
                </th>
                <th scope="col" className={cn(th, 'text-right')}>
                  Amount
                </th>
                {withStatus && (
                  <th scope="col" className={th}>
                    Status
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((r) => (
                <tr key={r.key} className={cn(r.status === 'void' && 'text-muted-foreground')}>
                  <td className={cn(td, 'font-medium')}>
                    {r.label}
                    <span className="block font-normal text-muted-foreground text-xs tabular-nums xl:hidden">
                      {dueDateText(r.dueOn)}
                    </span>
                  </td>
                  <td className={cn(td, 'whitespace-nowrap tabular-nums max-xl:hidden')}>
                    {dueDateText(r.dueOn)}
                  </td>
                  {/* The naira sits under a foreign amount, not in a column of its own: the
                    table fits the subscription's main column without scrolling. */}
                  <td className={cn(td, 'whitespace-nowrap text-right font-medium tabular-nums')}>
                    {moneyText(r.amount, r.currency)}
                    {r.amountNgn && (
                      <span className="block font-normal text-muted-foreground text-xs">
                        ≈ {moneyText(r.amountNgn, 'NGN')}
                      </span>
                    )}
                  </td>
                  {withStatus && (
                    <td className={cn(td, 'whitespace-nowrap')}>
                      {r.status && (
                        <StatusBadge tone={INSTALMENT_TONES[r.status]}>
                          {INSTALMENT_STATUS_LABELS[r.status]}
                        </StatusBadge>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <ul aria-label={caption} className="divide-y md:hidden">
            {shown.map((r) => (
              <li key={r.key} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium text-[13px]">{r.label}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {dueDateText(r.dueOn)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-medium text-[13px] tabular-nums">
                    {moneyText(r.amount, r.currency)}
                  </span>
                  {r.amountNgn && (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      ≈ {moneyText(r.amountNgn, 'NGN')}
                    </span>
                  )}
                  {r.status && (
                    <StatusBadge tone={INSTALMENT_TONES[r.status]}>
                      {INSTALMENT_STATUS_LABELS[r.status]}
                    </StatusBadge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {start + shown.length < rows.length && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setAll(true)}
          className="self-start max-md:h-11"
        >
          Show all {rows.length} rows
        </Button>
      )}
    </div>
  )
}

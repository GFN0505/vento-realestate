import {
  type Currency,
  dueDateText,
  INSTALMENT_STATUS_LABELS,
  type InstalmentStatus,
  moneyText,
} from '@vento/shared'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react'
import { useState } from 'react'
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
  /** Said as given instead of `amountNgn` ("≈ ₦4,268,880", the reschedule's whole naira). */
  approx?: string
  /** The paid part a reschedule kept of a split row: "Instalment 3 · part" (decision 0054). */
  part?: boolean
  /** What the marker says, when not just "part" ("part · paid" in a new schedule). */
  partNote?: string
  status?: InstalmentStatus
}

/** As `RESCHEDULE_WORDS.card.part` (`page-words.test.ts` checks), spelt out for the page chunk. */
export const PART = 'part'

/** "Instalment 3", then a quiet "· part" on a split row's paid part. */
function Label({ r }: { r: ScheduleTableRow }) {
  return (
    <>
      {r.label}
      {r.part && <span className="font-normal text-muted-foreground"> · {r.partNote ?? PART}</span>}
    </>
  )
}

/** The muted naira line under a foreign amount, or nothing. */
const approxOf = (r: ScheduleTableRow) =>
  r.approx ?? (r.amountNgn ? `≈ ${moneyText(r.amountNgn, 'NGN')}` : null)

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
 * **Show all 26 rows** (a toggle: **Show fewer** folds them again, and focus stays on it).
 */
export function ScheduleTable({
  rows,
  caption,
  limit = 6,
  dateColumn = true,
}: {
  rows: readonly ScheduleTableRow[]
  caption: string
  limit?: number
  /** Off in narrow places (the reschedule sheet's columns): the date always sits under the label. */
  dateColumn?: boolean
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
                {dateColumn && (
                  <th scope="col" className={cn(th, 'max-xl:hidden')}>
                    Due
                  </th>
                )}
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
                  <td className={cn(td, 'whitespace-nowrap font-medium')}>
                    <Label r={r} />
                    <span
                      className={cn(
                        'block font-normal text-muted-foreground text-xs tabular-nums',
                        dateColumn && 'xl:hidden',
                      )}
                    >
                      {dueDateText(r.dueOn)}
                    </span>
                  </td>
                  {dateColumn && (
                    <td className={cn(td, 'whitespace-nowrap tabular-nums max-xl:hidden')}>
                      {dueDateText(r.dueOn)}
                    </td>
                  )}
                  {/* The naira sits under a foreign amount, not in a column of its own: the
                    table fits the subscription's main column without scrolling. */}
                  <td className={cn(td, 'whitespace-nowrap text-right font-medium tabular-nums')}>
                    {moneyText(r.amount, r.currency)}
                    {approxOf(r) && (
                      <span className="block font-normal text-muted-foreground text-xs">
                        {approxOf(r)}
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
                  <span className="font-medium text-[13px]">
                    <Label r={r} />
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {dueDateText(r.dueOn)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-medium text-[13px] tabular-nums">
                    {moneyText(r.amount, r.currency)}
                  </span>
                  {approxOf(r) && (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {approxOf(r)}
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
      {(all || start + shown.length < rows.length) && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={all}
          onClick={() => setAll((on) => !on)}
          className="self-start max-md:h-11"
        >
          {all ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          {all ? 'Show fewer' : `Show all ${rows.length} rows`}
        </Button>
      )}
    </div>
  )
}

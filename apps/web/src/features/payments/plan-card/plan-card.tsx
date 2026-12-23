import {
  type Currency,
  currentScheduleLines,
  displayAmountNgn,
  dueDateText,
  moneyText,
  type ScheduleLine,
  type SubscriptionMoney,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { ScheduleTable } from '../schedule-table'
import { creditLine, heldLine, moneyLine, overdueLine, planHeaderLine } from './plan-card-words'

type Props = {
  money: SubscriptionMoney
  schedule: readonly ScheduleLine[]
  /** "24 months · 30% deposit". */
  planLine: string
  /** NGN per unit for a foreign plan: the "≈ ₦" beside each row. */
  rate: string | null
  /** Payments slice 2 adds **Record receipt** here. */
  action?: ReactNode
  /** A muted line under the plan, e.g. an imported sale's schedule note. */
  note?: string
  /** The day an ended sale ended: its rows are void, so no total, bar, balance or next due. */
  endedOn?: string | null
  /** Slice 8: the last approved reschedule's day ("· rescheduled 20 Dec 2026"); null when never. */
  rescheduledOn?: string | null
  /** Slice 8: under the rows, e.g. *Earlier schedules*. */
  footer?: ReactNode
}

/**
 * The Payment plan card (payments plan §8, board SubscriptionDetail): received of the total with
 * its %, balance, next due and anything overdue, then the rows with their derived badges. Rows a
 * reschedule replaced don't show here (slice 8: *Earlier schedules* lists them); rows voided by an
 * ending or a lapse still do, and a split row's paid part reads "Instalment 3 · part".
 */
export function PlanCard({
  money,
  schedule,
  planLine,
  rate,
  action,
  note,
  endedOn = null,
  rescheduledOn = null,
  footer,
}: Props) {
  const currency = money.currency as Currency
  const overdue = overdueLine(money)
  const held = heldLine(money)
  const credit = creditLine(money)
  return (
    <section
      aria-labelledby="plan-card"
      className="flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 id="plan-card" className="font-heading font-semibold text-[15px]">
            Payment plan
          </h2>
          <p className="text-[13px] text-muted-foreground">
            {planHeaderLine(planLine, rescheduledOn)}
          </p>
          {note && <p className="text-muted-foreground text-xs">{note}</p>}
        </div>
        {action}
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-[13px]">
          <span className="font-semibold tabular-nums">{moneyLine(money, endedOn !== null)}</span>
          {held && <span className="text-muted-foreground tabular-nums">, {held}</span>}
        </p>
        {!endedOn && (
          <Progress money={money} currency={currency} credit={credit} overdue={overdue} />
        )}
      </div>
      <ScheduleTable
        caption="Payment schedule"
        rows={currentScheduleLines(schedule).map((r) => ({
          key: r.id,
          label: r.label,
          dueOn: r.dueOn,
          amount: r.amount,
          currency: r.currency,
          amountNgn: rate && r.currency !== 'NGN' ? displayAmountNgn(r.amount, rate) : null,
          part: r.part,
          status: r.status,
        }))}
      />
      {footer}
    </section>
  )
}

/** The bar and the figures under it: balance, next due, credit and anything overdue. */
function Progress({
  money,
  currency,
  credit,
  overdue,
}: {
  money: SubscriptionMoney
  currency: Currency
  credit: string | null
  overdue: string | null
}) {
  return (
    <>
      <div
        role="progressbar"
        aria-label="Paid"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={money.percentPaid}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${money.percentPaid}%` }} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-3">
        <div className="flex flex-col">
          <dt className="text-muted-foreground text-xs">Balance</dt>
          <dd className="font-medium tabular-nums">{moneyText(money.balance, currency)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-muted-foreground text-xs">Next due</dt>
          <dd className="flex flex-col font-medium tabular-nums">
            {money.nextDue ? (
              <>
                <span>{moneyText(money.nextDue.amount, currency)}</span>
                <span className="font-normal text-muted-foreground text-xs">
                  {dueDateText(money.nextDue.dueOn)}
                </span>
              </>
            ) : (
              'Nothing due'
            )}
          </dd>
        </div>
        {credit && (
          <div className="flex flex-col">
            <dt className="text-muted-foreground text-xs">Credit</dt>
            <dd className="font-medium tabular-nums">{credit.replace(/^Credit /, '')}</dd>
          </div>
        )}
        {overdue && (
          <div className="col-span-2 flex flex-col sm:col-span-1">
            <dt className="text-muted-foreground text-xs">Overdue</dt>
            <dd className="font-medium text-destructive tabular-nums">{overdue}</dd>
          </div>
        )}
      </dl>
    </>
  )
}

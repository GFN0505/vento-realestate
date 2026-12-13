import { type Allocation, type Currency, Decimal, dueDateText, moneyText } from '@vento/shared'
import { CircleCheckIcon } from 'lucide-react'

type Props = {
  allocation: Allocation | null
  currency: Currency
  /** "Deposit fully paid." while the subscription waits for its deposit. */
  depositRowId: string | null
}

/**
 * Applied oldest due first (board RecordReceipt, no Edit split): each row this receipt pays, what
 * it takes and what's left, then any credit beyond the balance. Updates as the amount is typed;
 * the server applies it the same way and says so if anything changed meanwhile.
 */
export function AllocationPreview({ allocation, currency, depositRowId }: Props) {
  const credit = allocation && new Decimal(allocation.credit).gt(0) ? allocation.credit : null
  const depositPaid =
    depositRowId !== null &&
    allocation?.lines.some(
      (l) => l.scheduleRowId === depositRowId && new Decimal(l.leftAfter).isZero(),
    )
  return (
    <section aria-labelledby="allocation-title" className="flex flex-col gap-2">
      <h3 id="allocation-title" className="font-semibold text-muted-foreground text-xs">
        Applied oldest due first
      </h3>
      <div aria-live="polite" className="flex min-h-14 flex-col rounded-[10px] border">
        {!allocation ? (
          <p className="px-3.5 py-3 text-[13px] text-muted-foreground">
            Type the amount to see where it goes.
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {allocation.lines.map((l) => {
              const paid = new Decimal(l.leftAfter).isZero()
              return (
                <li
                  key={l.scheduleRowId}
                  className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{l.label}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      Due {dueDateText(l.dueOn)}
                      {' · '}
                      {paid ? 'paid' : `${moneyText(l.leftAfter, currency)} left`}
                    </span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">
                    {moneyText(l.amount, currency)}
                  </span>
                </li>
              )
            })}
            {credit && (
              <li className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">Kept as credit</span>
                  <span className="text-muted-foreground text-xs">
                    {moneyText(credit, currency)} is more than the balance. It will be kept as
                    credit.
                  </span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {moneyText(credit, currency)}
                </span>
              </li>
            )}
          </ul>
        )}
      </div>
      {depositPaid && (
        <p className="flex items-center gap-1.5 text-[13px] text-status-emerald-fg">
          <CircleCheckIcon aria-hidden className="size-4" />
          Deposit fully paid.
        </p>
      )}
    </section>
  )
}

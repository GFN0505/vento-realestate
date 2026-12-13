import { Decimal, moneyText, type ReceiptDetail } from '@vento/shared'

/** What comes off each row it paid, and off the credit it left. */
export function ComesOff({ r }: { r: ReceiptDetail }) {
  const credit = new Decimal(r.credit).gt(0)
  if (r.appliedTo.length === 0 && !credit) return null
  return (
    <section aria-labelledby={`${r.id}-off`} className="flex flex-col gap-1.5">
      <h3 id={`${r.id}-off`} className="font-semibold text-muted-foreground text-xs">
        Comes off
      </h3>
      <ul className="flex flex-col divide-y rounded-[10px] border text-[13px]">
        {r.appliedTo.map((l) => (
          <li key={l.scheduleRowId} className="flex justify-between gap-3 px-3.5 py-2">
            <span>{l.label}</span>
            <span className="font-medium tabular-nums">−{moneyText(l.amount, r.currency)}</span>
          </li>
        ))}
        {credit && (
          <li className="flex justify-between gap-3 px-3.5 py-2">
            <span>Credit</span>
            <span className="font-medium tabular-nums">−{moneyText(r.credit, r.currency)}</span>
          </li>
        )}
      </ul>
    </section>
  )
}

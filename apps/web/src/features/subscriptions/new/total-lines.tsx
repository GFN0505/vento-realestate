import { type Currency, moneyText } from '@vento/shared'
import type { Sale } from './sale-values'

/**
 * Contract price, Fees and **Total payable** (PR 6 review), as the server will store them: the
 * schedule's own totals, worked out with the shared maths. Price and Review show them; nothing
 * shows until the schedule can be built.
 */
export function TotalLines({ sale, currency }: { sale: Sale; currency: Currency }) {
  const t = sale.schedule?.totals
  if (!t || !sale.contract) return null
  const ngn = currency !== 'NGN' && t.totalNgn ? `≈ ${moneyText(t.totalNgn, 'NGN')}` : null
  return (
    <dl className="flex flex-col gap-1.5 text-[13px]">
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted-foreground">Contract price</dt>
        <dd className="tabular-nums">{moneyText(sale.contract, currency)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted-foreground">Fees</dt>
        <dd className="tabular-nums">{moneyText(t.chargesTotal, currency)}</dd>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-t pt-2">
        <dt className="font-semibold">Total payable</dt>
        <dd className="text-right font-semibold tabular-nums">
          {moneyText(t.total, currency)}
          {ngn && <span className="block font-normal text-muted-foreground text-xs">{ngn}</span>}
        </dd>
      </div>
    </dl>
  )
}

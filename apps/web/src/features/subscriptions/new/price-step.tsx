import { type Currency, moneyText, type SubscriptionDraft } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { DiscountField } from './discount-field'
import { listLine } from './flow-words'
import { FxBlock } from './fx-block'
import { fxStart, type Problems, type Sale, type SaleValues } from './sale-values'
import { TotalLines } from './total-lines'

const CURRENCIES: readonly { value: Currency; label: string }[] = [
  { value: 'NGN', label: 'NGN' },
  { value: 'USD', label: 'USD' },
  { value: 'GBP', label: 'GBP' },
  { value: 'EUR', label: 'EUR' },
]

type Props = {
  d: SubscriptionDraft
  v: SaleValues
  sale: Sale
  set: (patch: Partial<SaleValues>) => void
  problems: Problems
  refusal: string | null
}

/**
 * Price: the list price and its list, the discount, "Buyer pays in" (defaulted from where they
 * live) and, for a foreign currency, the rate. The contract price in the currency, with the naira.
 */
export function PriceStep({ d, v, sale, set, problems, refusal }: Props) {
  const foreign = v.currency !== 'NGN' ? v.currency : null
  return (
    <div className="flex flex-col gap-5">
      {refusal && (
        <p
          role="alert"
          className="rounded-[10px] border border-destructive/40 px-3 py-2 text-[13px] text-destructive"
        >
          {refusal}
        </p>
      )}
      <div className="flex flex-col gap-0.5">
        <span className="font-medium text-muted-foreground text-xs">List price</span>
        <span className="font-heading font-semibold text-xl tabular-nums">
          {d.listPrice ? moneyText(d.listPrice, 'NGN') : '—'}
        </span>
        <span className="text-[13px] text-muted-foreground">{listLine(d)}</span>
      </div>
      <DiscountField
        value={v.discount}
        onChange={(discount) => set({ discount })}
        limitPercent={d.discountLimitPercent}
        sale={sale}
        problems={problems}
      />
      <div className="flex flex-col gap-2">
        <span id="pays-in" className="font-medium text-sm">
          Buyer pays in
        </span>
        <FilterChips
          label="Buyer pays in"
          chips={CURRENCIES}
          value={v.currency}
          onChange={(currency) => set({ currency, fx: fxStart(d, currency) })}
        />
      </div>
      {foreign && (
        <FxBlock
          d={d}
          currency={foreign}
          value={v.fx}
          onChange={(fx) => set({ fx })}
          sale={sale}
          problems={problems}
        />
      )}
      <div className="rounded-[10px] border bg-card px-3.5 py-3">
        <TotalLines sale={sale} currency={v.currency} />
      </div>
    </div>
  )
}

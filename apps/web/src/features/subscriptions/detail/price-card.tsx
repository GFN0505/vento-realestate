import {
  type Currency,
  DISCOUNT_REASON_LABELS,
  moneyText,
  priceChangeWords,
  type SubscriptionDetail,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { ngnBeside, rateWords, totalPayable } from '../subscription-words'

function Line({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-[13px]">
      <dt className="min-w-0 text-muted-foreground">
        {label}
        {hint && <span className="block text-xs">{hint}</span>}
      </dt>
      <dd className="shrink-0 text-right font-medium tabular-nums">{children}</dd>
    </div>
  )
}

/** "Repeat buyer · approved", "Outright payment". */
function discountHint(s: SubscriptionDetail): string | undefined {
  const l = s.lines
  if (!l.discountReason) return undefined
  const reason = l.discountNote ?? DISCOUNT_REASON_LABELS[l.discountReason]
  return l.discountBasis === 'approved' ? `${reason} · approved` : reason
}

/**
 * Price (board SubscriptionDetail): list price and its list, the discount with its reason, the
 * plan's change, the contract price in its currency with the naira and the rate, the charges, and
 * Total payable (contract price and fees). Charges are never discounted.
 */
export function PriceCard({ s }: { s: SubscriptionDetail }) {
  const l = s.lines
  const currency = s.currency as Currency
  const change = priceChangeWords(l.planChangePercent)
  const ngn = ngnBeside(currency, l.contractPriceNgn)
  const { fees, total } = totalPayable(s)
  return (
    <section aria-labelledby="price-card" className={CARD}>
      <h2 id="price-card" className={CARD_TITLE}>
        Price
      </h2>
      <dl className="flex flex-col divide-y">
        {/* An imported sale has no price list (decision 0048): its list price is its contract price
            in naira (at the sale's rate for a foreign one). */}
        <Line label="List price" hint={l.priceListName ?? 'Imported · no price list'}>
          {moneyText(l.listPrice, 'NGN')}
        </Line>
        {l.discountAmount !== '0.00' && (
          <Line label="Discount" hint={discountHint(s)}>
            −{moneyText(l.discountAmount, 'NGN')}
          </Line>
        )}
        {change && (
          <Line label={`${l.planName} plan · ${change}`}>
            {moneyText(l.planChangeAmount, 'NGN').replace(/^(?!−)/, '+')}
          </Line>
        )}
        <Line label="Contract price" hint={l.fx ? rateWords(currency, l.fx) : undefined}>
          <span className="block font-semibold">{moneyText(l.contractPrice, currency)}</span>
          {ngn && <span className="block font-normal text-muted-foreground text-xs">{ngn}</span>}
        </Line>
        {s.charges.map((c) => (
          <Line
            key={c.name}
            label={c.name}
            hint={c.due === 'with_deposit' ? 'With the deposit' : 'With the last instalment'}
          >
            {moneyText(c.amount, currency)}
          </Line>
        ))}
        {s.charges.length > 0 && (
          <Line label="Total payable" hint={`With ${moneyText(fees, currency)} in fees`}>
            <span className="block font-semibold">{moneyText(total, currency)}</span>
          </Line>
        )}
      </dl>
    </section>
  )
}

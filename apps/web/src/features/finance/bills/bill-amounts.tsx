import {
  type Bill,
  Decimal,
  moneyText,
  vatOnPoText,
  vatTreatmentText,
  WHT_INCOMPLETE_TEXT,
  WHT_PREVIEW_NOTE,
  WHT_UNVERIFIED_NOTE,
  whtHowText,
  whtMissingText,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { vatRateLabel } from './bills-words'

function Row({
  label,
  detail,
  children,
  strong,
  part,
}: {
  label: string
  detail?: ReactNode
  children: ReactNode
  strong?: boolean
  /** Part of the row above ("of which WHT kept back"): indented, no rule between them. */
  part?: boolean
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-4 border-t py-2 first:border-t-0 text-[13px]',
        part && '-mt-1.5 border-t-0 pt-0 pl-4',
      )}
    >
      <dt className="min-w-0">
        <span className={strong ? 'font-semibold' : 'text-muted-foreground'}>{label}</span>
        {detail && <span className="block text-muted-foreground text-xs">{detail}</span>}
      </dt>
      <dd
        className={cn('shrink-0 text-right tabular-nums', strong ? 'font-semibold' : 'font-medium')}
      >
        {children}
      </dd>
    </div>
  )
}

const ngn = (amount: string | Decimal) => moneyText(amount, 'NGN')

/** Live payments' WHT kept back (decision 0084: a reversed payment kept nothing back). */
function keptBack(bill: Bill): Decimal {
  return bill.payments
    .filter((p) => p.reversal?.state !== 'reversed')
    .reduce((sum, p) => sum.plus(p.wht), new Decimal(0))
}

/**
 * Amounts (board VendorBill): Goods (or the lines before VAT), VAT with how it posts once
 * approved, any rounding, the bill total; once paid in part or in full, what was paid, the WHT
 * kept back and what's left (slice 9). Then, while something is left, WHT as a preview
 * ("about", today's rule, on what's left) and what the bank pays after it. WHT is on the amount
 * before VAT and is worked out again on the payment date.
 */
export function BillAmounts({ bill }: { bill: Bill }) {
  const t = bill.totals
  const paid = new Decimal(bill.paid)
  const partly = bill.status === 'part_paid'
  const left = partly ? new Decimal(bill.outstanding) : new Decimal(t.total)
  const allGoods = bill.lines.every((l) => l.kind === 'po')
  const noVat = new Decimal(t.vat).isZero()
  const rounding = new Decimal(t.rounding)
  // Paid in full: nothing left to preview.
  const wht = bill.status === 'paid' ? null : bill.whtPreview
  const whtLines = wht?.lines.filter((l) => l.category !== 'none') ?? []
  const whtTotal = wht ? new Decimal(wht.total) : null
  const incomplete = whtLines.some((l) => l.missing)
  return (
    <section aria-labelledby="bill-amounts" className={CARD}>
      <h2 id="bill-amounts" className={CARD_TITLE}>
        Amounts
      </h2>
      <dl className="flex flex-col">
        <Row label={allGoods ? 'Goods' : 'Before VAT'}>{ngn(t.subtotal)}</Row>
        <Row
          label={!noVat && bill.vatRule ? vatRateLabel(bill.vatRule.rate) : 'VAT'}
          detail={
            <>
              {noVat && (
                <span className="block">
                  {bill.vendorTax.vatRegistered ? 'None on these lines' : 'Not VAT registered'}
                </span>
              )}
              {bill.vatOnCosts && !noVat && (
                <span className="block">{vatTreatmentText(bill.vatOnCosts)}</span>
              )}
              {bill.vatOnPo && (
                <span className="block font-medium text-status-amber-fg">
                  {vatOnPoText(bill.vatOnPo)}
                </span>
              )}
            </>
          }
        >
          {ngn(t.vat)}
        </Row>
        {!rounding.isZero() && (
          <Row label="Rounding" detail="The invoice total against the lines, under ₦1.00">
            {rounding.isNegative() ? `− ${ngn(rounding.abs())}` : ngn(rounding)}
          </Row>
        )}
        <Row label="Bill total" strong>
          {ngn(t.total)}
        </Row>
        {!paid.isZero() && (
          <>
            <Row label="Paid">{ngn(paid)}</Row>
            <Row label="of which WHT kept back" part>
              {ngn(keptBack(bill))}
            </Row>
            <Row label="Left to pay" strong>
              {ngn(bill.outstanding)}
            </Row>
          </>
        )}
        {wht && whtTotal && whtLines.length > 0 && (
          <>
            <Row
              label={partly ? 'WHT on the rest about' : 'WHT about'}
              detail={whtLines.map((l) => (
                <span key={l.position} className="block">
                  {l.missing || !l.rate
                    ? whtMissingText(l.category)
                    : whtHowText(l.category, l.rate, l.doubled)}
                  {whtLines.length > 1 && !l.missing && l.amount && ` · ${ngn(l.amount)}`}
                </span>
              ))}
            >
              <span className="text-status-rose-fg">− {ngn(whtTotal)}</span>
            </Row>
            {/* A line with no rule would make the figure look smaller than it is. */}
            <Row
              label="To pay after WHT about"
              detail={incomplete ? WHT_INCOMPLETE_TEXT : undefined}
            >
              {incomplete ? (
                <span className="text-muted-foreground">Not worked out</span>
              ) : (
                <span className="text-status-emerald-fg">{ngn(left.minus(whtTotal))}</span>
              )}
            </Row>
          </>
        )}
      </dl>
      {wht && whtLines.length > 0 && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          WHT is on the amount before VAT. {WHT_PREVIEW_NOTE}
          {!wht.verified && ` ${WHT_UNVERIFIED_NOTE}`}
          {wht.smallBusinessNote && <span className="mt-1 block">{wht.smallBusinessNote}</span>}
        </p>
      )}
    </section>
  )
}

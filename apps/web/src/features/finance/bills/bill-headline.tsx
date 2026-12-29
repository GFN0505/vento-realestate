import { type Bill, moneyText } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'

/**
 * One line on how the bill stands against its PO (plan §7, phones: "PO-0007, 2 deliveries and
 * this bill agree"); null for a void bill. Free lines say so.
 */
export function matchSummary(bill: Bill): { text: string; tone: 'ok' | 'warn' | 'plain' } | null {
  if (bill.status === 'void') return null
  const match = bill.match
  if (!match || match.lines.length === 0) {
    return { text: 'No purchase order: lines typed from the invoice', tone: 'plain' }
  }
  const po = match.purchaseOrder.reference
  if (match.lines.some((l) => l.result === 'over_unbilled')) {
    return { text: `More than ${po} has received and not billed`, tone: 'warn' }
  }
  if (match.lines.some((l) => l.result === 'rate_differs')) {
    return { text: `A rate differs from ${po}`, tone: 'warn' }
  }
  const deliveries = new Set(match.lines.flatMap((l) => l.deliveries.map((d) => d.reference))).size
  const taken =
    deliveries === 0 ? '' : `, ${deliveries} ${deliveries === 1 ? 'delivery' : 'deliveries'}`
  return { text: `${po}${taken} and this bill agree`, tone: 'ok' }
}

/** The bill total, large, under the title, with the match in one line (board VendorBillMobile). */
export function BillHeadline({ bill }: { bill: Bill }) {
  const summary = matchSummary(bill)
  return (
    <div className="flex flex-col gap-1">
      <p
        className={cn(
          'font-heading font-semibold text-[28px] leading-[1.1] tracking-[-0.03em] tabular-nums',
          bill.status === 'void' && 'text-muted-foreground line-through',
        )}
      >
        <span className="sr-only">Bill total </span>
        {moneyText(bill.total, 'NGN')}
      </p>
      {summary && (
        <p
          className={cn(
            'text-[13px] tabular-nums',
            summary.tone === 'ok' && 'text-status-emerald-fg',
            summary.tone === 'warn' && 'font-semibold text-status-amber-fg',
            summary.tone === 'plain' && 'text-muted-foreground',
          )}
        >
          {summary.text}
        </p>
      )}
    </div>
  )
}

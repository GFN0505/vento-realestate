import type { GrnRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { naira } from '@/features/projects/costs/money-words'
import { receiptMeta, receiptSummary } from './receipt-words'

/**
 * One delivery in a list (the PO's *Deliveries*, the Purchases tab's): reference, what came,
 * who and how, and its value. Everything wraps on phones (no truncation), the value taking its
 * own right-aligned line below 640 px. A reversed one is struck through and says so.
 */
export function DeliveryRowContent({ receipt: r, withPo }: { receipt: GrnRow; withPo: boolean }) {
  const struck = r.reversed && 'text-muted-foreground line-through'
  const value = (
    <span className={cn('font-medium text-[13px] tabular-nums', struck)}>{naira(r.value)}</span>
  )
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 font-semibold text-sm">
          <span className={cn(struck)}>
            {withPo ? `${r.reference} · ${r.po.reference}` : r.reference}
          </span>
          {r.reversed && (
            <span className="font-semibold text-status-rose-fg text-xs">Reversed</span>
          )}
        </span>
        <span className={cn('text-pretty text-[13px] tabular-nums', struck)}>
          {receiptSummary(r)}
        </span>
        <span className="text-pretty text-muted-foreground text-xs">
          {withPo ? `${r.vendor.name} · ` : ''}
          {receiptMeta(r)}
        </span>
        <span className="self-end sm:hidden">{value}</span>
      </span>
      <span className="shrink-0 max-sm:hidden">{value}</span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </>
  )
}

export const deliveryRow =
  'flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5'

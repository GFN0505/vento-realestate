import { Link } from '@tanstack/react-router'
import type { PermissionModule, SourceTarget } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canView, canViewModule, type NavAccess, navItem } from '@/features/shell/nav'

/*
 * An entry's source as a link (Finance slice 4 plan §5 "Sources", §7): a receipt, a sale, a
 * purchase order's delivery, the opening balances or a vendor bill (Finance slice 8). Shown only to someone who can open that
 * module; the page there checks again (cosmetic, plan §5). A removed source has no target.
 */

const MODULE: Readonly<Record<Exclude<SourceTarget['kind'], 'purchase_order'>, PermissionModule>> =
  {
    receipt: 'finance',
    subscription: 'sales',
    opening_balances: 'accounting',
    vendor_bill: 'finance',
  }

/**
 * Purchase orders are Projects' sub-page with their own flag (procurement), so their nav item.
 * Bills are Finance's with their own flag (`finance.vendor_bills`). Also gates the close
 * checklist's PO and Bills links (cosmetic: the page checks again).
 */
export function canOpen(access: NavAccess, kind: SourceTarget['kind']): boolean {
  if (kind === 'purchase_order') return canView(access, navItem('purchase-orders'))
  if (kind === 'vendor_bill' && !access.features.has('finance.vendor_bills')) return false
  return canViewModule(access, MODULE[kind])
}

export const SOURCE_LINK =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/** A link inside a sentence, 44 px tall on phones (site staff tap these with gloves on). */
export const TAP = 'max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** Whether this viewer gets a link for the target. */
export function useCanOpenSource(target: SourceTarget | null): target is SourceTarget {
  const access = useEffectiveAccess()
  return target !== null && canOpen(access, target.kind)
}

type Props = {
  target: SourceTarget | null
  children: ReactNode
  className?: string
  /** Shown instead when there's no link (removed, or not this viewer's module). */
  fallback?: ReactNode
}

export function SourceLink({ target, children, className, fallback = children }: Props) {
  const open = useCanOpenSource(target)
  if (!open || !target) return <>{fallback}</>
  const cls = cn(SOURCE_LINK, className)
  switch (target.kind) {
    case 'receipt':
      return (
        <Link
          to="/finance/receipts/{-$receiptId}"
          params={{ receiptId: target.receiptId }}
          preload="intent"
          className={cls}
        >
          {children}
        </Link>
      )
    case 'subscription':
      return (
        <Link
          to="/sales/subscriptions/{-$subscriptionId}"
          params={{ subscriptionId: target.subscriptionId }}
          preload="intent"
          className={cls}
        >
          {children}
        </Link>
      )
    case 'purchase_order':
      return (
        <Link
          to="/purchase-orders/$poId"
          params={{ poId: target.purchaseOrderId }}
          search={{ grn: target.goodsReceiptId }}
          preload="intent"
          className={cls}
        >
          {children}
        </Link>
      )
    case 'opening_balances':
      return (
        <Link
          to="/finance/accounting/books/opening"
          search={{ entity: target.entityId }}
          preload="intent"
          className={cls}
        >
          {children}
        </Link>
      )
    case 'vendor_bill':
      return (
        <Link
          to="/finance/bills/{-$billId}"
          params={{ billId: target.billId }}
          preload="intent"
          className={cls}
        >
          {children}
        </Link>
      )
  }
}

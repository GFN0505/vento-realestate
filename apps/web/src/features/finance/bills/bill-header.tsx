import { Link } from '@tanstack/react-router'
import type { Bill } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  BanIcon,
  BanknoteIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  PencilIcon,
  SendIcon,
} from 'lucide-react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { BillHeadline } from './bill-headline'
import { VOID_WAITING_ID } from './bill-notes'
import { BILLS_COPY, billBadge } from './bills-words'
import { preloadPayBill } from './pay-bill-lazy'

export type BillHeaderActions = {
  /** Each is null when the viewer can't take it in this state. */
  edit: (() => void) | null
  send: { label: string; run: () => void; pending: boolean; blocked: string | null } | null
  void: (() => void) | null
  /** Record payment (slice 9): `blocked` says why it's off (a void waiting). */
  pay: { run: () => void; blocked: string | null } | null
}

const BAR =
  'flex items-center gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2'

// 44px tall on phones, as every tap target.
const link =
  'rounded-sm font-medium text-foreground underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * The bill's header (board VendorBill): "BILL-0001 · BUA-INV-55821" and its status, then vendor,
 * PO and company; a draft's **Edit** and **Send for approval** (Send again after it came back),
 * and ⋯ **Void bill**. An approved or part-paid bill's primary is **Record payment** (slice 9),
 * off with the reason while a void waits.
 */
export function BillHeader({ bill, actions }: { bill: Bill; actions: BillHeaderActions }) {
  const online = useOnline()
  const badge = billBadge(bill.status)
  const { edit, send, pay } = actions
  // A void waiting says why Record payment is off in its own banner (BillVoidWaiting).
  const reason = send?.blocked ?? null
  return (
    <header className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-x-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              tabIndex={-1}
              className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
            >
              {bill.number}
              <span className="font-normal text-muted-foreground"> · {bill.invoiceNumber}</span>
            </h1>
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          </div>
          <p className="text-pretty text-[13px] text-muted-foreground tabular-nums">
            <Link
              to="/vendors/{-$vendorId}"
              params={{ vendorId: bill.vendor.id }}
              preload="intent"
              className={link}
            >
              {bill.vendor.name}
            </Link>
            {bill.match ? (
              <>
                {' · '}
                <Link
                  to="/purchase-orders/$poId"
                  params={{ poId: bill.match.purchaseOrder.id }}
                  preload="intent"
                  className={link}
                >
                  {bill.match.purchaseOrder.reference}
                </Link>
              </>
            ) : (
              // A void bill has no match left, but it still came from its PO.
              bill.purchaseOrder && ` · ${bill.purchaseOrder}`
            )}
            {' · '}
            {bill.companyName}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {(edit || send || pay) && (
            // The state's actions; on phones they stick above the tabs, ⋯ stays by the title.
            <div className={BAR}>
              {edit && (
                <Button variant="outline" onClick={edit} className="max-md:h-11 max-md:flex-1">
                  <PencilIcon aria-hidden />
                  {BILLS_COPY.edit}
                </Button>
              )}
              {send && (
                <Button
                  data-bill-send
                  onClick={send.run}
                  disabled={send.pending || send.blocked !== null || !online}
                  aria-busy={send.pending || undefined}
                  aria-describedby={send.blocked ? 'bill-send-blocked' : undefined}
                  title={online ? undefined : BILLS_COPY.offline}
                  className="max-md:h-11 max-md:flex-1 max-md:shadow-lg"
                >
                  {send.pending ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <SendIcon aria-hidden />
                  )}
                  {send.label}
                </Button>
              )}
              {pay && (
                <Button
                  data-bill-pay
                  onClick={pay.blocked ? undefined : pay.run}
                  onPointerEnter={preloadPayBill}
                  onFocus={preloadPayBill}
                  // Focusable while off, so the banner's reason is read with it.
                  aria-disabled={pay.blocked !== null || undefined}
                  aria-describedby={pay.blocked ? VOID_WAITING_ID : undefined}
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:h-11 max-md:flex-1 max-md:shadow-lg"
                >
                  <BanknoteIcon aria-hidden />
                  {BILLS_COPY.recordPayment}
                </Button>
              )}
            </div>
          )}
          {actions.void && (
            <DropdownMenu>
              <DropdownMenuTrigger data-bill-more aria-label="More actions" className={menuTrigger}>
                <EllipsisIcon aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={actions.void}
                  className="max-md:min-h-11"
                >
                  <BanIcon aria-hidden />
                  {BILLS_COPY.voidBill}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {reason && (
        <p id="bill-send-blocked" className="text-pretty text-[13px] text-muted-foreground">
          {reason}
        </p>
      )}
      <BillHeadline bill={bill} />
    </header>
  )
}

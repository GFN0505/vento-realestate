import { useQueries, useQuery } from '@tanstack/react-query'
import {
  type Currency,
  dueDateText,
  type HeldCashRow,
  moneyText,
  type SubscriptionDetail,
} from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { client, orpc } from '@/lib/orpc'
import { canShareFiles } from '@/lib/pdf-share'
import { can } from '@/lib/permissions'
import { ClearHeldDialog, type HeldReceipt } from '../held/clear-held-dialog'
import { PaidTwiceFlag } from '../paid-twice/paid-twice-flag'
import { subscriptionReceiptsQuery } from '../receipts/receipts-queries'
import { useReceiptPdf } from '../receipts/use-receipt-pdf'
import { PayCardLine } from './pay-card-line'
import { PaymentRow } from './payment-row'
import { SaleAccountLine } from './sale-account-line'

const FIRST = 5

/**
 * Payments on a subscription (board SubscriptionDetail; Sales slice 3 plan §8): its receipts,
 * newest first, the latest 5 then **Show all**, each with its PDF once issued, for anyone who sees
 * the subscription. Each held receipt is read on its own for Compliance editors (why, who
 * recorded it, whether they may clear it), so **Clear** never depends on an organization-wide
 * list. An imported sale's paid to date (Sales slice 5) comes first: "Paid before Vento Real
 * Estate · as at 30 Nov 2026", never a numbered receipt. With Paystack (slices 11–12) the
 * buyer's own account (*Pay by transfer*, ⋯ **Check for a missed transfer**) and the card link
 * (*Pay by card*, **Copy payment link**) come first.
 */
export function PaymentsCard({
  s,
  onRequery = null,
}: {
  s: SubscriptionDetail
  /** Opens Check for a missed transfer (`?sheet=requery`); null where the page can't. */
  onRequery?: (() => void) | null
}) {
  const access = useEffectiveAccess()
  const seesReceipts = can(access.permissions, 'finance', 'view')
  const clears = can(access.permissions, 'compliance', 'edit')
  const list = useQuery(subscriptionReceiptsQuery(s.id))
  const [all, setAll] = useState(false)
  const items = list.data?.items ?? []
  const opening = list.data?.opening ?? null
  const shown = all ? items : items.slice(0, FIRST)
  const heldIds = clears ? items.filter((r) => r.status === 'held').map((r) => r.id) : []
  const held = useQueries({
    queries: heldIds.map((id) =>
      orpc.finance.heldCash.get.queryOptions({ input: { id }, staleTime: 30_000, retry: 1 }),
    ),
  })
  const heldById = new Map(held.flatMap((q) => (q.data ? [[q.data.id, q.data] as const] : [])))
  const [clearing, setClearing] = useState<HeldReceipt | null>(null)
  const pdf = useReceiptPdf({
    link: (receiptId) =>
      client.sales.subscriptions.receiptLink({ subscriptionId: s.id, receiptId }),
  })
  const share = canShareFiles()
    ? (r: { id: string; number: string }) =>
        void pdf.share(r.id, `Receipt ${r.number} · ${s.unit.number} · ${s.buyer.name}`)
    : null
  const clear = (h: HeldCashRow) =>
    setClearing({
      id: h.id,
      number: h.number,
      amount: h.amount,
      currency: h.currency,
      buyerName: h.buyerName,
      recordedByName: h.recordedByName,
      reason: h.reason,
    })
  return (
    <section aria-labelledby="payments-card" className={CARD}>
      <h2 id="payments-card" className={CARD_TITLE}>
        Payments
      </h2>
      <PaidTwiceFlag subscriptionId={s.id} />
      <SaleAccountLine s={s} onRequery={onRequery} />
      <PayCardLine s={s} />
      {list.isError && !list.data ? (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-[13px] text-muted-foreground">
            Payments couldn't load.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void list.refetch()}
            disabled={list.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !list.data ? (
        <Skeleton aria-hidden className="h-14 w-full" />
      ) : items.length === 0 && !opening ? (
        <p className="text-[13px] text-muted-foreground">No payments recorded yet.</p>
      ) : (
        <>
          <ul className="flex flex-col divide-y">
            {opening && (
              <li className="flex items-baseline justify-between gap-4 py-2.5 text-[13px]">
                <span className="min-w-0">
                  <span className="block font-medium">Paid before Vento Real Estate</span>
                  <span className="block text-muted-foreground text-xs">
                    as at {dueDateText(opening.asAt)} · imported
                  </span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {moneyText(opening.amount, opening.currency as Currency)}
                </span>
              </li>
            )}
            {shown.map((r) => (
              <PaymentRow
                key={r.id}
                r={r}
                held={heldById.get(r.id)}
                heldLoading={clears && r.status === 'held' && !heldById.has(r.id)}
                seesReceipts={seesReceipts}
                pdf={pdf}
                share={share}
                onClear={clear}
              />
            ))}
          </ul>
          {items.length > FIRST && !all && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setAll(true)}
              className="self-start max-md:h-11"
            >
              <ChevronDownIcon aria-hidden />
              Show all {items.length} payments
            </Button>
          )}
        </>
      )}
      <ClearHeldDialog receipt={clearing} onClose={() => setClearing(null)} />
    </section>
  )
}

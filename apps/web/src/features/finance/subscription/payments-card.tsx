import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  dueDateText,
  moneyText,
  RECEIPT_METHOD_LABELS,
  type SubscriptionDetail,
} from '@vento/shared'
import { DownloadIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { useState } from 'react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { client, orpc } from '@/lib/orpc'
import { canShareFiles } from '@/lib/pdf-share'
import { can } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { receiptBadge } from '../finance-words'
import { ClearHeldDialog, type HeldReceipt } from '../held/clear-held-dialog'
import { subscriptionReceiptsQuery } from '../receipts/receipts-queries'
import { useReceiptPdf } from '../receipts/use-receipt-pdf'

/**
 * Payments on a subscription (board SubscriptionDetail; Sales slice 3 plan §8): its receipts,
 * newest first, each with its PDF once issued, for anyone who sees the subscription. A held
 * receipt shows **Clear** to Compliance editors, or why they can't, in place.
 */
export function PaymentsCard({ s }: { s: SubscriptionDetail }) {
  const access = useEffectiveAccess()
  const seesReceipts = can(access.permissions, 'finance', 'view')
  const clears = can(access.permissions, 'compliance', 'edit')
  const list = useQuery(subscriptionReceiptsQuery(s.id))
  const items = list.data?.items ?? []
  const anyHeld = items.some((r) => r.status === 'held')
  // Who may clear what: one read, only when something is held and they might.
  const held = useQuery({
    ...orpc.finance.heldCash.list.queryOptions({ input: {}, staleTime: 30_000, retry: 1 }),
    enabled: clears && anyHeld,
  })
  const [clearing, setClearing] = useState<HeldReceipt | null>(null)
  const pdf = useReceiptPdf({
    link: (receiptId) =>
      client.sales.subscriptions.receiptLink({ subscriptionId: s.id, receiptId }),
  })
  const share = canShareFiles()
  return (
    <section aria-labelledby="payments-card" className={CARD}>
      <h2 id="payments-card" className={CARD_TITLE}>
        Payments
      </h2>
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
      ) : items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No payments recorded yet.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {items.map((r) => {
            const badge = receiptBadge(r.status)
            const row = held.data?.items.find((h) => h.id === r.id)
            const isHeld = r.status === 'held'
            return (
              <li key={r.id} className="flex flex-col gap-2 py-2.5">
                <div className="flex items-start justify-between gap-2 text-[13px]">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold tabular-nums">
                      {seesReceipts ? (
                        <Link
                          to="/finance/receipts/{-$receiptId}"
                          params={{ receiptId: r.id }}
                          preload="intent"
                          className="rounded-sm underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {r.number}
                        </Link>
                      ) : (
                        r.number
                      )}
                      <span
                        className={cn(
                          'font-medium',
                          r.status === 'reversed' && 'text-muted-foreground line-through',
                        )}
                      >
                        {' · '}
                        {moneyText(r.amount, r.currency)}
                      </span>
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {dueDateText(r.receivedOn)} · {RECEIPT_METHOD_LABELS[r.method]}
                    </span>
                  </span>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isHeld && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pdf.busy !== null}
                      aria-busy={pdf.pending('download', r.id) || undefined}
                      aria-label={`Download PDF, ${r.number}`}
                      onClick={() => void pdf.download(r.id)}
                      className="max-md:h-11"
                    >
                      {pdf.pending('download', r.id) ? (
                        <LoaderCircleIcon aria-hidden className="animate-spin" />
                      ) : (
                        <DownloadIcon aria-hidden />
                      )}
                      PDF
                    </Button>
                  )}
                  {!isHeld && r.status !== 'reversed' && share && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pdf.busy !== null}
                      aria-label={`Share ${r.number}`}
                      onClick={() =>
                        void pdf.share(
                          r.id,
                          `Receipt ${r.number} · ${s.unit.number} · ${s.buyer.name}`,
                        )
                      }
                      className="max-md:h-11"
                    >
                      {pdf.pending('share', r.id) ? (
                        <LoaderCircleIcon aria-hidden className="animate-spin" />
                      ) : (
                        <Share2Icon aria-hidden />
                      )}
                      Share
                    </Button>
                  )}
                  {isHeld && clears && row && !row.refusal && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setClearing({
                          id: r.id,
                          number: r.number,
                          amount: r.amount,
                          currency: r.currency,
                          buyerName: s.buyer.name,
                          recordedByName: row.recordedByName,
                          reason: row.reason,
                        })
                      }
                      className="max-md:h-11"
                    >
                      Clear
                    </Button>
                  )}
                  {isHeld && row?.refusal && (
                    <p className="text-muted-foreground text-xs">{row.refusal}</p>
                  )}
                  {isHeld && !row && (!clears || !held.isPending) && (
                    <p className="text-muted-foreground text-xs">
                      Counts on the balance. The receipt goes out once it's cleared.
                    </p>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <ClearHeldDialog receipt={clearing} onClose={() => setClearing(null)} />
    </section>
  )
}

import { Link } from '@tanstack/react-router'
import {
  dueDateText,
  type HeldCashRow,
  HOLD_REASON_LABELS,
  moneyText,
  RECEIPT_METHOD_LABELS,
  type SubscriptionReceipt,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { DownloadIcon, LoaderCircleIcon, Share2Icon } from 'lucide-react'
import { receiptBadge } from '../finance-words'
import type { useReceiptPdf } from '../receipts/use-receipt-pdf'

type Props = {
  r: SubscriptionReceipt
  /** Compliance's view of a held receipt (who recorded it, why, whether this person may clear). */
  held: HeldCashRow | undefined
  /** Still asking whether this person may clear it. */
  heldLoading: boolean
  seesReceipts: boolean
  pdf: ReturnType<typeof useReceiptPdf>
  /** Phones that share files. */
  share: ((r: SubscriptionReceipt) => void) | null
  onClear: (held: HeldCashRow) => void
}

const linkClass =
  'rounded-sm underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * One receipt on the subscription: number and amount, date and method, status; **PDF** (and
 * **Share** on phones) beside it once issued; a held one says why and who recorded it, with
 * **Clear** for someone who may, or who can.
 */
export function PaymentRow({ r, held, heldLoading, seesReceipts, pdf, share, onClear }: Props) {
  const badge = receiptBadge(r.status)
  const isHeld = r.status === 'held'
  return (
    <li className="flex flex-col gap-1.5 py-2.5">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-semibold tabular-nums">
            {seesReceipts ? (
              <Link
                to="/finance/receipts/{-$receiptId}"
                params={{ receiptId: r.id }}
                preload="intent"
                className={linkClass}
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
          <span className="truncate text-muted-foreground text-xs tabular-nums">
            {dueDateText(r.receivedOn)} · {RECEIPT_METHOD_LABELS[r.method]}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {isHeld ? (
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          ) : (
            <>
              {r.status === 'reversed' && (
                <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={pdf.busy !== null}
                aria-busy={pdf.pending('download', r.id) || undefined}
                aria-label={`Download PDF, ${r.number}`}
                onClick={() => void pdf.download(r.id)}
                className="max-md:size-11 max-md:p-0"
              >
                {pdf.pending('download', r.id) ? (
                  <LoaderCircleIcon aria-hidden className="animate-spin" />
                ) : (
                  <DownloadIcon aria-hidden />
                )}
                <span className="max-md:sr-only">PDF</span>
              </Button>
              {share && r.status !== 'reversed' && (
                <Button
                  variant="outline"
                  size="icon"
                  disabled={pdf.busy !== null}
                  aria-label={`Share ${r.number}`}
                  onClick={() => share(r)}
                  className="max-md:size-11"
                >
                  {pdf.pending('share', r.id) ? (
                    <LoaderCircleIcon aria-hidden className="animate-spin" />
                  ) : (
                    <Share2Icon aria-hidden />
                  )}
                </Button>
              )}
            </>
          )}
        </span>
      </div>
      {isHeld && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <p className="text-muted-foreground text-xs">
            {held
              ? `${HOLD_REASON_LABELS[held.reason]} · recorded by ${held.recordedByName}. `
              : ''}
            {held?.refusal ?? "It counts already; the receipt goes out once it's cleared."}
          </p>
          {held && !held.refusal && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onClear(held)}
              className="max-md:h-11"
            >
              Clear
            </Button>
          )}
          {heldLoading && <span className="sr-only">Checking who can clear it</span>}
        </div>
      )}
    </li>
  )
}

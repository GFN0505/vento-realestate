import { useQuery } from '@tanstack/react-query'
import { type Currency, moneyText, REFUND_STATUS_LABELS, type RefundSummary } from '@vento/shared'
import { HandCoinsIcon } from 'lucide-react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { cn } from '@/lib/utils'
import { preloadRecordRefund } from './record-refund-lazy'
import { refundQuery } from './refund-queries'
import { paymentWords, quoteLines, REFUND_COPY, refundHeadline } from './refund-words'

type Props = {
  subscriptionId: string
  /** Opens Record refund payment (`?sheet=record-refund`); the server decides who may. */
  onRecord: () => void
}

/**
 * The *Refund* card on an ended sale with money received (Sales slice 7 plan §6): the refund due
 * with what's been paid, the terms and clause it came from (and any changed deduction with its
 * reason), each payment oldest first, and **Record refund payment** for Finance create while
 * something is left. Read by Sales view or Finance view.
 */
export function RefundCard({ subscriptionId, onRecord }: Props) {
  const query = useQuery(refundQuery(subscriptionId))
  const r = query.data
  return (
    <section aria-labelledby="refund-card" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="refund-card" className={CARD_TITLE}>
          {REFUND_COPY.title}
        </h2>
        {r && (
          <StatusBadge tone={r.status === 'paid' ? 'emerald' : 'amber'}>
            {REFUND_STATUS_LABELS[r.status]}
          </StatusBadge>
        )}
      </div>
      {query.isError && !r ? (
        <div className="flex items-center justify-between gap-3">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {REFUND_COPY.loadError}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : r === undefined ? (
        <div aria-hidden className="flex flex-col gap-2">
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : r === null ? null : (
        <Loaded r={r} onRecord={onRecord} />
      )}
    </section>
  )
}

function Loaded({ r, onRecord }: { r: RefundSummary; onRecord: () => void }) {
  const quote = quoteLines(r)
  const left = r.status !== 'paid'
  return (
    <>
      <div className="flex flex-col gap-1">
        {/* What's still to pay leads while anything is; due and paid are its caption. */}
        {left ? (
          <>
            <p className="font-semibold text-[15px] tabular-nums">
              {moneyText(r.outstanding, r.currency as Currency)} still to pay
            </p>
            <p className="text-[13px] tabular-nums">{refundHeadline(r)}</p>
          </>
        ) : (
          <p className="font-semibold text-[15px] tabular-nums">{refundHeadline(r)}</p>
        )}
        <p className="text-[13px] text-muted-foreground tabular-nums">{quote.line}</p>
        {quote.changed && <p className="text-[13px] text-muted-foreground">{quote.changed}</p>}
      </div>
      {r.payments.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{REFUND_COPY.noPayments}</p>
      ) : (
        <ul aria-label="Refund payments" className="flex flex-col divide-y rounded-[10px] border">
          {r.payments.map((p) => {
            const words = paymentWords(p)
            return (
              <li
                key={p.id}
                className="flex flex-col gap-0.5 px-3.5 py-2.5 text-[13px] md:flex-row-reverse md:items-start md:justify-between md:gap-4"
              >
                {/* The amount reads first on a phone and sits right-aligned in a column from md. */}
                <span className="flex flex-wrap items-baseline gap-x-2 md:shrink-0 md:flex-col md:items-end">
                  <span className="font-semibold tabular-nums">{words.amount}</span>
                  {words.ngn && (
                    <span className="text-muted-foreground text-xs tabular-nums">{words.ngn}</span>
                  )}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-muted-foreground text-xs tabular-nums">{words.meta}</span>
                  {p.fxRateOff && (
                    <span className="text-status-amber-fg text-xs">
                      This rate is further from the sale’s rate than your FX tolerance.
                    </span>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {left && r.can.recordPayment && (
        <Button
          onClick={onRecord}
          onPointerEnter={preloadRecordRefund}
          onFocus={preloadRecordRefund}
          className={cn('w-fit max-md:h-11 max-md:w-full')}
        >
          <HandCoinsIcon aria-hidden />
          {REFUND_COPY.record}
        </Button>
      )}
    </>
  )
}

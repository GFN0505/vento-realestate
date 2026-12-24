import { useQuery } from '@tanstack/react-query'
import { type Currency, moneyText, REFUND_STATUS_LABELS, type RefundSummary } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { HandCoinsIcon } from 'lucide-react'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { preloadRecordRefund } from './record-refund-lazy'
import { refundQuery } from './refund-queries'
import { keptBasis, paymentWords, REFUND_COPY, refundHeadline } from './refund-words'

type Props = {
  subscriptionId: string
  /** Opens Record refund payment (`?sheet=record-refund`); the server decides who may. */
  onRecord: () => void
}

/**
 * The *Refund* card on an ended sale with money received (Sales slice 7 plan §6): what's still to
 * pay, then how the refund was worked out (Received, Kept with its clause or changed deduction and
 * why, Refund due), each payment oldest first, and **Record refund payment** for Finance create while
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

const row = 'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-2 text-[13px]'

function Loaded({ r, onRecord }: { r: RefundSummary; onRecord: () => void }) {
  const c = r.currency as Currency
  const kept = keptBasis(r)
  const left = r.status !== 'paid'
  return (
    <>
      {/* What's still to pay leads while anything is; once paid, that it was. */}
      <div className="flex flex-col gap-0.5">
        <p className="font-semibold text-[15px] tabular-nums">
          {left ? `${moneyText(r.outstanding, c)} still to pay` : refundHeadline(r)}
        </p>
        {r.status === 'part_paid' && (
          <p className="text-[13px] text-muted-foreground tabular-nums">
            {moneyText(r.refunded, c)} paid so far
          </p>
        )}
      </div>
      <dl
        aria-label="How the refund was worked out"
        className="flex flex-col divide-y tabular-nums"
      >
        <div className={row}>
          <dt>Received</dt>
          <dd className="text-right font-medium">{moneyText(r.received, c)}</dd>
        </div>
        <div className={row}>
          <dt>
            Kept
            <span className="block text-muted-foreground text-xs">{kept.basis}</span>
            {kept.changed && (
              <span className="block text-pretty text-muted-foreground text-xs">
                {kept.changed}
              </span>
            )}
          </dt>
          <dd className="text-right font-medium">− {moneyText(r.kept, c)}</dd>
        </div>
        <div className={cn(row, 'font-semibold')}>
          <dt>Refund due</dt>
          <dd className="text-right">{moneyText(r.due, c)}</dd>
        </div>
      </dl>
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

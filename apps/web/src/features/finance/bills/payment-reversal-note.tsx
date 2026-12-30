import { Link } from '@tanstack/react-router'
import type { BillPayment } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { CircleSlashIcon, Clock3Icon, LoaderCircleIcon, Undo2Icon } from 'lucide-react'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { focusOnArrival, seeLink, useRequest } from './bill-notes'
import { BILLS_COPY, PAYMENT_REVERSE } from './bills-words'

type Reversal = NonNullable<BillPayment['reversal']>
type Ended = NonNullable<BillPayment['reversalEnded']>

/**
 * A payment's reversal waiting for approval (decision 0084): who decides, who asked and why, and
 * that the payment stands meanwhile. Someone who may decide it sees **Review reversal**; its asker
 * **See the request** and **Cancel request**; anyone else who can open Approvals, the request.
 */
export function ReversalWaiting({
  paymentId,
  reversal,
}: {
  paymentId: string
  reversal: Reversal
}) {
  const online = useOnline()
  const access = useEffectiveAccess()
  // Cancelled, the payment's ⋯ comes back once the bill is read again: focus goes to it.
  const cancel = useCancelRequest(
    () => focusOnArrival(`[data-payment-more="${paymentId}"]`),
    PAYMENT_REVERSE,
  )
  const request = useRequest(reversal.requestId ?? undefined)
  const requestId = reversal.requestId
  const mine = request.data?.isOwn === true
  const decides = request.data?.canDecide === true
  const waitingFor = request.data?.waitingFor
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-status-amber-border bg-status-amber-bg px-3 py-2.5">
      {/* Where focus lands after Send for approval (the ⋯ it came from is gone). */}
      <p
        tabIndex={-1}
        data-payment-waiting={paymentId}
        className="flex min-w-0 flex-1 basis-56 items-start gap-2 rounded-sm text-[13px] leading-snug outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        <span className="min-w-0 text-pretty">
          <span className="font-semibold text-status-amber-fg">
            {decides
              ? 'Reversal waiting for your approval'
              : `Reversal waiting for approval${waitingFor ? ` by ${waitingFor}` : ''}`}
          </span>
          <span className="block text-muted-foreground">
            Asked by {reversal.by} · “{reversal.reason}”
          </span>
          <span className="block text-muted-foreground text-xs">
            The payment stands until the reversal is approved.
            {mine && ` ${BILLS_COPY.askerNote}`}
          </span>
        </span>
      </p>
      {requestId && (
        <div className="flex shrink-0 items-center gap-2">
          {decides ? (
            <Button asChild size="sm" className="max-md:h-11">
              <Link to="/approvals" search={{ id: requestId }}>
                Review reversal
              </Link>
            </Button>
          ) : (
            access.approvals === true && (
              <Link
                to="/approvals"
                search={{ tab: mine ? 'mine' : undefined, id: requestId }}
                className={seeLink}
              >
                See the request
              </Link>
            )
          )}
          {request.data?.canCancel === true && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => cancel.mutate(requestId)}
              disabled={cancel.isPending || !online}
              aria-busy={cancel.isPending || undefined}
              title={online ? undefined : BILLS_COPY.offline}
              className="max-md:h-11"
            >
              {cancel.isPending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Cancel request
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/** "Reversed 14 Dec 2026 by Aisha Bello · “Paid twice” · JE-0240". */
export function ReversedLine({ reversal }: { reversal: Reversal }) {
  const parts = [
    `Reversed${reversal.on ? ` ${formatDate(reversal.on)}` : ''} by ${reversal.by}`,
    `“${reversal.reason}”`,
    ...(reversal.entry ? [reversal.entry.number] : []),
  ]
  return (
    <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
      <Undo2Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <span className="min-w-0 text-pretty">
        <span className="font-semibold text-status-rose-fg">{parts[0]}</span>
        {parts.length > 1 && ` · ${parts.slice(1).join(' · ')}`}
      </span>
    </p>
  )
}

const ENDED_WORDS: Readonly<Record<Ended['how'], (by: string) => string>> = {
  rejected: (by) => `Reversal rejected by ${by}`,
  expired: () => 'Reversal request expired',
  out_of_date: () => 'Reversal request went out of date: the bill changed',
}

/** "Reversal rejected by Aisha Bello · “The bank confirmed it.”": the payment stands. */
export function ReversalEndedLine({ ended }: { ended: Ended }) {
  return (
    <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
      <CircleSlashIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 text-pretty">
        <span className="font-medium text-foreground">{ENDED_WORDS[ended.how](ended.by)}</span>
        {ended.comment && ` · “${ended.comment}”`}
      </span>
    </p>
  )
}

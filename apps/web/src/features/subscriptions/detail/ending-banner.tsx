import { useQuery } from '@tanstack/react-query'
import type { PendingEnd, SubscriptionDetail } from '@vento/shared'
import { CircleSlashIcon, Clock3Icon } from 'lucide-react'
import { WaitingForApproval, waitingLine } from '@/features/approvals/send/waiting-for-approval'
import { orpc } from '@/lib/orpc'
import { endedByLine, waitingWhat } from './ending-words'

/**
 * Under the header (Sales slice 7 plan §6): an ended sale says who ended it, who approved it and
 * why ("Ended by Grace Umeh · approved by Aisha Bello, Olumide Bankole · Missed payments", with the
 * **Why?** under it); an ending waiting for approval says so ("Default waiting for approval by
 * Finance"), with **Cancel request** for whoever asked. From the sale, so nothing shifts in.
 */
export function EndingBanner({ s }: { s: Pick<SubscriptionDetail, 'ending' | 'pendingEnd'> }) {
  if (s.ending) {
    return (
      <section
        aria-label="Sale ended"
        className="flex items-start gap-2.5 rounded-[12px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3"
      >
        <CircleSlashIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
        <p className="min-w-0 text-[13px] leading-snug">
          <span className="font-semibold text-status-rose-fg">{endedByLine(s.ending)}</span>
          <br />
          <span className="text-pretty text-muted-foreground text-xs">{s.ending.note}</span>
        </p>
      </section>
    )
  }
  if (s.pendingEnd) return <EndingWaiting pending={s.pendingEnd} />
  return null
}

/** The request says when it was asked; the sale already knows who it waits for. */
function EndingWaiting({ pending }: { pending: PendingEnd }) {
  const what = waitingWhat(pending.kind)
  const request = useQuery(
    orpc.approvals.get.queryOptions({
      input: { id: pending.requestId },
      staleTime: 30_000,
      retry: 1,
    }),
  ).data
  if (request && request.status === 'pending') {
    return (
      <WaitingForApproval
        what={what}
        actionKey="sales.subscription.end"
        detail="the sale stays as it is until it's approved"
        pending={{
          requestId: pending.requestId,
          waitingFor: request.waitingFor ?? pending.waitingFor,
          requestedAt: request.createdAt,
          isOwn: pending.isOwn,
        }}
      />
    )
  }
  // Not everyone who sees the sale can open the request: the line still says it waits.
  return (
    <section
      aria-label="Approval"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3"
    >
      <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
      <p role="status" className="text-[13px] leading-snug">
        <span className="font-semibold text-status-amber-fg">
          {waitingLine(pending.waitingFor, what)}
        </span>
        <br />
        <span className="text-muted-foreground text-xs">
          The sale stays as it is until it's approved
        </span>
      </p>
    </section>
  )
}

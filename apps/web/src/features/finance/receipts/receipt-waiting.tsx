import { useQuery } from '@tanstack/react-query'
import { Clock3Icon } from 'lucide-react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { orpc } from '@/lib/orpc'

/**
 * The reversal waiting for approval (board Approvals, "What the requester sees on the record"):
 * the receipt says so in place of Reverse, so nobody thinks it's already reversed. The request
 * itself says who it waits for and whether the viewer may **Cancel request**.
 */
export function ReceiptWaiting({ requestId }: { requestId: string }) {
  const request = useQuery(
    orpc.approvals.get.queryOptions({ input: { id: requestId }, staleTime: 30_000, retry: 1 }),
  )
  const r = request.data
  if (r && r.status === 'pending') {
    return (
      <WaitingForApproval
        what="Reversal"
        detail="the money counts until it's approved"
        pending={{
          requestId,
          waitingFor: r.waitingFor ?? 'an approver',
          requestedAt: r.createdAt,
          isOwn: r.canCancel,
        }}
      />
    )
  }
  // The request can't be opened by everyone who sees the receipt: the line still says it waits.
  return (
    <section
      aria-label="Approval"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3"
    >
      <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
      <p role="status" className="text-[13px] leading-snug">
        <span className="font-semibold text-status-amber-fg">Reversal waiting for approval</span>
        <br />
        <span className="text-muted-foreground text-xs">The money counts until it's approved</span>
      </p>
    </section>
  )
}

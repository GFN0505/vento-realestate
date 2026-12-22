import type { PendingEnd, SubscriptionDetail } from '@vento/shared'
import { CircleSlashIcon } from 'lucide-react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { endedByLine, endedTitle, waitingWhat } from './ending-words'

/**
 * Under the header (Sales slice 7 plan §6): an ended sale says what ended it, who and why in a
 * quiet slate card, AA in both themes ("Defaulted 20 Nov 2026 · Missed payments", then "Ended by Grace Umeh, approved by
 * Aisha Bello, Olumide Bankole" and the **Why?**); an ending waiting for approval says so
 * ("Default waiting for approval by Finance"), with **Cancel request** for whoever asked. All of
 * it comes with the sale (review, PR 8): not everyone who sees the sale can open the request.
 */
export function EndingBanner({ s }: { s: Pick<SubscriptionDetail, 'ending' | 'pendingEnd'> }) {
  if (s.ending) {
    return (
      <section
        aria-label="Sale ended"
        className="flex items-start gap-2.5 rounded-[12px] border border-status-slate-border bg-status-slate-bg px-3.5 py-3"
      >
        <CircleSlashIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-slate-fg" />
        <div className="min-w-0 text-[13px] leading-snug">
          <p>{endedTitle(s.ending)}</p>
          <p className="text-pretty text-status-slate-fg text-xs">{endedByLine(s.ending)}</p>
          {s.ending.note ? (
            <p className="mt-1 text-pretty text-status-slate-fg text-xs">{s.ending.note}</p>
          ) : null}
        </div>
      </section>
    )
  }
  if (s.pendingEnd) return <EndingWaiting pending={s.pendingEnd} />
  return null
}

function EndingWaiting({ pending }: { pending: PendingEnd }) {
  const perms = useEffectiveAccess().permissions
  // Finance, then Owner, by default: **See the request** only for the maker or a likely approver.
  const canApprove = can(perms, 'finance', 'approve') || can(perms, 'sales', 'approve')
  return (
    <WaitingForApproval
      what={waitingWhat(pending.kind)}
      actionKey="sales.subscription.end"
      canOpen={pending.isOwn || canApprove}
      detail="the sale stays as it is until it's approved"
      pending={{
        requestId: pending.requestId,
        waitingFor: pending.waitingFor,
        requestedAt: pending.requestedAt,
        isOwn: pending.isOwn,
      }}
    />
  )
}

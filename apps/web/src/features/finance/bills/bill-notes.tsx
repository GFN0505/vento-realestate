import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Bill } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { BanIcon, Clock3Icon, LoaderCircleIcon, XCircleIcon } from 'lucide-react'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { orpc } from '@/lib/orpc'
import { BILLS_COPY } from './bills-words'
import { BILL_APPROVE } from './use-bill-send'

const seeLink =
  'rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * A bill waiting for approval (the shared *WaitingForApproval*'s look): who decides it, that
 * nothing posts meanwhile and that its maker can't approve it; **See the request** and, when the
 * request says the viewer may (its maker, while pending), **Cancel request** (back to draft).
 */
export function BillWaiting({ bill }: { bill: Bill }) {
  const online = useOnline()
  const cancel = useCancelRequest(undefined, BILL_APPROVE)
  const requestId = bill.waiting?.requestId ?? ''
  // The request knows who may cancel it (the engine refuses anyone else), never a name match.
  const request = useQuery({
    ...orpc.approvals.get.queryOptions({ input: { id: requestId }, staleTime: 30_000, retry: 1 }),
    enabled: bill.waiting !== null,
  })
  if (!bill.waiting) return null
  const own = request.data?.canCancel === true
  const mine = request.data?.isOwn === true
  return (
    <section
      aria-label="Approval"
      className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3"
    >
      <div role="status" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        <p className="min-w-0 text-[13px] leading-snug">
          <span className="font-semibold text-status-amber-fg">
            Waiting for approval{bill.waitingFor ? ` by ${bill.waitingFor}` : ''}
          </span>
          <br />
          <span className="text-muted-foreground text-xs">
            Nothing posts to the books until it's approved. {BILLS_COPY.makerNote}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Link
          to="/approvals"
          search={{ tab: mine ? 'mine' : undefined, id: bill.waiting.requestId }}
          className={seeLink}
        >
          See the request
        </Link>
        {own && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => bill.waiting && cancel.mutate(bill.waiting.requestId)}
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
    </section>
  )
}

/** What came back on a draft: rejected (with the approver's words), expired or out of date. */
export function cameBackTitle(c: NonNullable<Bill['cameBack']>): string | null {
  switch (c.kind) {
    case 'rejected':
      return `Rejected${c.by ? ` by ${c.by}` : ''}`
    case 'expired':
      return 'The approval request expired'
    case 'stale':
      return 'Sent back: the bill changed after it was sent'
    default:
      // The sender cancelled it themselves: nothing to tell them.
      return null
  }
}

export function BillCameBack({ bill }: { bill: Bill }) {
  const c = bill.cameBack
  const title = bill.status === 'draft' && c ? cameBackTitle(c) : null
  if (!c || !title) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3 text-[13px]"
    >
      <XCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <p className="min-w-0 leading-snug">
        <span className="font-semibold text-status-rose-fg">{title}</span>
        {c.note && <span className="text-muted-foreground"> · “{c.note}”</span>}
        <br />
        <span className="text-muted-foreground text-xs">
          Change what's needed, then send it again.
        </span>
      </p>
    </div>
  )
}

/** Voided: when, who and why; the bill's number stays used and what it took is free again. */
export function BillVoided({ bill }: { bill: Bill }) {
  const v = bill.voided
  if (bill.status !== 'void' || !v) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3 text-[13px]"
    >
      <BanIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <p className="min-w-0 leading-snug">
        <span className="font-semibold text-status-rose-fg">
          Voided {formatDate(v.at)} by {v.by}
        </span>
        <span className="text-muted-foreground"> · “{v.reason}”</span>
        <br />
        <span className="text-muted-foreground text-xs">
          {bill.voidEntry
            ? `${bill.voidEntry.number} reverses its entry. What it billed is free to bill again.`
            : 'Nothing was posted. What it billed is free to bill again.'}
        </span>
      </p>
    </div>
  )
}

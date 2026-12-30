import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Bill } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { BanIcon, Clock3Icon, LoaderCircleIcon, XCircleIcon } from 'lucide-react'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { BILL_VOID, BILLS_COPY } from './bills-words'
import { BILL_APPROVE } from './use-bill-send'

export const seeLink =
  'rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** After Cancel request the button is gone: focus goes to the page's title, not `<body>`. */
/** The void banner's words: Record payment points at them while it's off. */
export const VOID_WAITING_ID = 'bill-void-waiting'

export function focusTitle() {
  document.querySelector<HTMLElement>('main h1')?.focus()
}

/**
 * Focus what will appear once the bill is read again (a payment's ⋯ after Cancel request); the
 * title if it hasn't come within about two seconds.
 */
export function focusOnArrival(selector: string, frames = 120) {
  const el = document.querySelector<HTMLElement>(selector)
  if (el) return el.focus()
  if (frames === 0) return focusTitle()
  requestAnimationFrame(() => focusOnArrival(selector, frames - 1))
}

/** The request behind a waiting note: who may cancel or decide it, never a name match. */
export function useRequest(requestId: string | undefined) {
  return useQuery({
    ...orpc.approvals.get.queryOptions({
      input: { id: requestId ?? '' },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: requestId !== undefined,
  })
}

/**
 * A bill waiting for approval (the shared *WaitingForApproval*'s look): who decides it, that
 * nothing posts meanwhile and that its maker can't approve it; **See the request** for someone
 * who can open Approvals and, when the request says the viewer may (its maker, while pending),
 * **Cancel request** (back to draft).
 */
export function BillWaiting({ bill }: { bill: Bill }) {
  const online = useOnline()
  const access = useEffectiveAccess()
  const cancel = useCancelRequest(focusTitle, BILL_APPROVE)
  const request = useRequest(bill.waiting?.requestId)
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
        {access.approvals === true && (
          <Link
            to="/approvals"
            search={{ tab: mine ? 'mine' : undefined, id: bill.waiting.requestId }}
            className={seeLink}
          >
            See the request
          </Link>
        )}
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

/**
 * An approved bill's void waiting for approval (decision 0082): who decides, who asked and why,
 * that the bill stays approved and in the books meanwhile. Someone who may decide it sees
 * **Review void**; its asker sees that they can't approve it, **See the request** and **Cancel
 * request** (the bill stays approved); anyone else who can open Approvals, **See the request**.
 */
export function BillVoidWaiting({ bill }: { bill: Bill }) {
  const online = useOnline()
  const access = useEffectiveAccess()
  const cancel = useCancelRequest(focusTitle, BILL_VOID)
  const v = bill.voidWaiting
  const request = useRequest(v?.requestId)
  if (!v) return null
  const own = request.data?.canCancel === true
  const mine = request.data?.isOwn === true
  const decides = request.data?.canDecide === true
  return (
    <section
      aria-label="Void"
      className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3"
    >
      <div role="status" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        <p id={VOID_WAITING_ID} className="min-w-0 text-pretty text-[13px] leading-snug">
          <span className="font-semibold text-status-amber-fg">
            {decides
              ? 'Void waiting for your approval'
              : `Void waiting for approval${v.waitingFor ? ` by ${v.waitingFor}` : ''}`}
          </span>
          <br />
          <span className="text-muted-foreground">
            Requested by {v.by} · “{v.reason}”
          </span>
          <br />
          <span className="text-muted-foreground text-xs">
            The bill stays approved and in the books until the void is approved.
            {mine && ` ${BILLS_COPY.askerNote}`}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {decides ? (
          <Button asChild size="sm" className="max-md:h-11">
            <Link to="/approvals" search={{ id: v.requestId }}>
              Review void
            </Link>
          </Button>
        ) : (
          access.approvals === true && (
            <Link
              to="/approvals"
              search={{ tab: mine ? 'mine' : undefined, id: v.requestId }}
              className={seeLink}
            >
              See the request
            </Link>
          )
        )}
        {own && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => cancel.mutate(v.requestId)}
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

/** A rejected or expired void on a bill still approved (decision 0082); a cancelled one is silent. */
export function voidEndedTitle(e: NonNullable<Bill['voidEnded']>): string {
  switch (e.kind) {
    case 'rejected':
      return `Void rejected${e.by ? ` by ${e.by}` : ''}`
    case 'expired':
      return 'The void request expired'
    default:
      return "The void request couldn't run"
  }
}

export function BillVoidEnded({ bill }: { bill: Bill }) {
  const e = bill.voidEnded
  if (bill.status !== 'approved' || !e || bill.voidWaiting) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3 text-[13px]"
    >
      <XCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <p className="min-w-0 text-pretty leading-snug">
        <span className="font-semibold text-status-rose-fg">{voidEndedTitle(e)}</span>
        {e.note && <span className="text-muted-foreground"> · “{e.note}”</span>}
        <br />
        <span className="text-muted-foreground text-xs">{BILLS_COPY.voidStaysApproved}</span>
      </p>
    </div>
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
          {v.askedBy && v.askedBy !== v.by ? `, asked by ${v.askedBy}` : ''}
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

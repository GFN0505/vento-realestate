import { Link } from '@tanstack/react-router'
import type { PoDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, LoaderCircleIcon, TriangleAlertIcon, XCircleIcon } from 'lucide-react'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { PO_APPROVE } from './procurement-queries'
import { PROCUREMENT_COPY } from './procurement-words'

const seeLink =
  'rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3'

/**
 * A draft waiting for approval (the shared *WaitingForApproval*'s look): who decides it, that
 * nothing is ordered meanwhile and that whoever drafted or changed it can't approve it; **See
 * the request** and, for those who can send it, **Cancel request** (the server lets only the
 * sender cancel and says so to anyone else).
 */
export function PoWaiting({ po, canCancel }: { po: PoDetail; canCancel: boolean }) {
  const online = useOnline()
  const cancel = useCancelRequest(undefined, PO_APPROVE)
  const waiting = po.waiting
  if (!waiting) return null
  return (
    <section
      aria-label="Approval"
      className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3"
    >
      <div role="status" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        <p className="min-w-0 text-[13px] leading-snug">
          <span className="font-semibold text-status-amber-fg">
            Waiting for approval by {waiting.waitingOn}
          </span>
          <br />
          <span className="text-muted-foreground text-xs">
            Nothing is ordered until it's approved. {PROCUREMENT_COPY.makerNote}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Link to="/approvals" search={{ id: waiting.requestId }} className={seeLink}>
          See the request
        </Link>
        {canCancel && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => cancel.mutate(waiting.requestId)}
            disabled={cancel.isPending || !online}
            aria-busy={cancel.isPending || undefined}
            title={online ? undefined : PROCUREMENT_COPY.offlinePo}
            className="max-md:h-11"
          >
            {cancel.isPending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {PROCUREMENT_COPY.cancelRequest}
          </Button>
        )}
      </div>
    </section>
  )
}

/**
 * A draft whose last request was rejected or expired (board PODetail): "Rejected by Aisha Bello ·
 * "Use Lekki Building Supplies"", so the maker can **Edit** and **Send again** (the header's).
 */
export function PoSentBack({ po }: { po: PoDetail }) {
  const d = po.lastDecision
  if (po.status !== 'draft' || po.waiting || !d || d.outcome === 'cancelled') return null
  const title =
    d.outcome === 'rejected'
      ? `Rejected${d.by ? ` by ${d.by}` : ''} on ${formatDate(d.at)}`
      : `The approval request expired on ${formatDate(d.at)}`
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-[12px] border border-status-rose-border bg-status-rose-bg px-3.5 py-3 text-[13px]"
    >
      <XCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <p className="min-w-0">
        <span className="font-semibold text-status-rose-fg">{title}</span>
        {d.comment && <span className="block text-foreground">“{d.comment}”</span>}
        <span className="block text-muted-foreground text-xs">
          Edit the PO if needed, then send it again.
        </span>
      </p>
    </div>
  )
}

const WARNINGS = {
  no_tin: (name: string) =>
    `No TIN for ${name}. Finance will deduct WHT at the higher rate unless one is added.`,
  registration_expiring: (name: string) =>
    `${name}'s registration expires soon. Ask them for the renewed certificate.`,
  registration_expired: (name: string) =>
    `${name}'s registration has expired. Upload the renewed certificate to issue this PO.`,
} as const

/** The vendor's warnings on a draft (plan §5 `warnings`), amber or rose, each with its fix. */
export function PoWarnings({ po }: { po: PoDetail }) {
  if (po.status !== 'draft' || po.warnings.length === 0) return null
  return (
    <ul className="flex flex-col gap-2">
      {po.warnings.map((w) => (
        <li
          key={w}
          className={
            w === 'registration_expired'
              ? 'flex items-start gap-2 text-[13px] text-status-rose-fg'
              : 'flex items-start gap-2 text-[13px] text-status-amber-fg'
          }
        >
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {WARNINGS[w](po.vendor.name)}
        </li>
      ))}
    </ul>
  )
}

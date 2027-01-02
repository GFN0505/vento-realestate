import { Link } from '@tanstack/react-router'
import { APPROVAL_COPY, type PendingApproval } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, LoaderCircleIcon } from 'lucide-react'
import { ageText } from '../approval-words'
import { useCancelRequest } from '../use-cancel-request'

/** "Waiting for approval by Owner or Admin"; "Clearing waiting for approval by Finance". */
export function waitingLine(waitingFor: string, what?: string): string {
  return what
    ? `${what} waiting for approval by ${waitingFor}`
    : `Waiting for approval by ${waitingFor}`
}

/**
 * The record's status while a request waits (board Approvals, "What the requester sees on the
 * record"): it replaces the action, so nobody thinks the change already happened. The maker can
 * **Cancel request**. The record carries `pendingApproval`, so this needs no request of its own.
 */
export function WaitingForApproval({
  pending,
  what,
  detail = "nothing changes until it's approved",
  note,
  canOpen = true,
  landmark = true,
  inline = false,
  actionKey,
  onCancelled,
  className,
}: {
  pending: PendingApproval
  /** What waits, when the record has several actions: "Clearing". */
  what?: string
  /** The line's end: "sales stay blocked until it's approved". */
  detail?: string
  /** The whole second line, when the record words it itself ("Asked by Grace Umeh on …"). */
  note?: string
  /** **See the request**: off for people who can't open it (not the maker, can't approve). */
  canOpen?: boolean
  /**
   * A region named "Approval". Off where several can show at once or it sits inside another
   * region (an encumbrance card, the parcel's banner), so landmarks stay unique.
   */
  landmark?: boolean
  /** No box of its own: a row inside a banner that already has the waiting tone. */
  inline?: boolean
  /** The request's action, so **Cancel request** refreshes the records it touches. */
  actionKey?: string
  /** After **Cancel request** succeeds: where focus goes, as the banner is about to leave. */
  onCancelled?: () => void
  className?: string
}) {
  const online = useOnline()
  const cancel = useCancelRequest(onCancelled, actionKey)
  const Wrapper = landmark ? 'section' : 'div'
  return (
    <Wrapper
      aria-label={landmark ? 'Approval' : undefined}
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-2.5',
        !inline &&
          'rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3',
        className,
      )}
    >
      <div role="status" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        {!inline && (
          <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        )}
        <p className="min-w-0 text-[13px] leading-snug">
          <span className="font-semibold text-status-amber-fg">
            {waitingLine(pending.waitingFor, what)}
          </span>
          <br />
          {/* A record's own note may break onto a second line ("\n", B7's bank account). */}
          <span className="whitespace-pre-line text-muted-foreground text-xs">
            {note ?? `Requested ${ageText(pending.requestedAt)} · ${detail}`}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {canOpen && (
          <Link
            to="/approvals"
            search={{ tab: pending.isOwn ? 'mine' : undefined, id: pending.requestId }}
            className="rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center"
          >
            See the request
          </Link>
        )}
        {pending.isOwn && (
          // Never a submit: the banner sits inside record forms (the bank account sheet), where a
          // submit would save the record instead of cancelling the request (B7 review U1).
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => cancel.mutate(pending.requestId)}
            disabled={cancel.isPending || !online}
            aria-busy={cancel.isPending || undefined}
            title={online ? undefined : APPROVAL_COPY.offline}
            className="max-md:h-11"
          >
            {cancel.isPending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {cancel.isPending ? 'Cancelling…' : 'Cancel request'}
          </Button>
        )}
      </div>
    </Wrapper>
  )
}

import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ApprovalActionKey, RemittanceRow } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { CircleXIcon, Clock3Icon, LoaderCircleIcon, Undo2Icon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { cardHeadingOf, focusLater, takeFocus } from './focus-later'
import { reversalEndedText, reversedParts, TAXES_COPY } from './taxes-words'

type Reversal = NonNullable<RemittanceRow['reversal']>

export const REMITTANCE_REVERSE: ApprovalActionKey = 'finance.wht_remittance.reverse'

const seeLink =
  'rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * A remittance's reversal waiting for approval (decision 0086): who decides, who asked and why,
 * and that the remittance and its credit notes stand meanwhile. Someone who may decide it sees
 * **Review reversal**; its asker **See the request** and **Cancel request**.
 */
export function RemittanceReversalWaiting({
  remittanceId,
  reversal,
}: {
  remittanceId: string
  reversal: Reversal
}) {
  const online = useOnline()
  const access = useEffectiveAccess()
  const note = useRef<HTMLParagraphElement>(null)
  // Sent from the sheet: this note takes focus once it arrives.
  useEffect(() => takeFocus(`waiting:${remittanceId}`, note.current), [remittanceId])
  // Cancelled: the card's heading holds focus until ⋯ is back.
  const cancel = useCancelRequest(
    () => focusLater(`more:${remittanceId}`, cardHeadingOf(note.current)),
    REMITTANCE_REVERSE,
  )
  const requestId = reversal.requestId
  const request = useQuery({
    ...orpc.approvals.get.queryOptions({
      input: { id: requestId ?? '' },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: requestId !== null,
  })
  const mine = request.data?.isOwn === true
  const decides = request.data?.canDecide === true
  const waitingFor = request.data?.waitingFor
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-status-amber-border bg-status-amber-bg px-3 py-2.5">
      <p
        ref={note}
        tabIndex={-1}
        data-remittance-waiting={remittanceId}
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
            The remittance and its credit notes stand until the reversal is approved.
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
              title={online ? undefined : TAXES_COPY.reverseOffline}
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

/** The last reversal ask ended unapproved: "Reversal rejected by Olumide Bankole · “…”". */
export function RemittanceReversalEnded({
  ended,
}: {
  ended: NonNullable<RemittanceRow['reversalEnded']>
}) {
  return (
    <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
      <CircleXIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 text-pretty">{reversalEndedText(ended)}</span>
    </p>
  )
}

/** "Reversed 20 Jan 2027 by Olumide Bankole · “Wrong reference” · JE-0251". */
export function RemittanceReversedLine({ reversal }: { reversal: Reversal }) {
  const [head, ...rest] = reversedParts(reversal)
  return (
    <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
      <Undo2Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-rose-fg" />
      <span className="min-w-0 text-pretty">
        <span className="font-semibold text-status-rose-fg">{head}</span>
        {rest.length > 0 && ` · ${rest.join(' · ')}`}
      </span>
    </p>
  )
}

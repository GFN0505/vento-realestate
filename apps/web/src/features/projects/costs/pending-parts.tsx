import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { APPROVAL_COPY } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, LoaderCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { BOQ_CHANGE } from '@/features/approvals/boq-import-rows'
import { useCancelRequest } from '@/features/approvals/use-cancel-request'
import { CHANGE_COPY } from './budget-change-words'
import { invalidateCosts } from './costs-queries'

/*
 * A BoQ change waiting for approval (decision 0038), wherever it shows: the item's row and
 * sheet, the phase's pending strip, the import's summary. The maker can **Cancel request**;
 * nothing had changed, so nothing needs putting back.
 */

/** A quiet text link, tall enough to hit: 24 px on desktop, 44 px on phones (WCAG 2.5.8). */
export const QUIET_LINK =
  'inline-flex min-h-6 items-center rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

/** **See the request** in the inbox (My requests for the maker). */
export function SeeRequest({ requestId, mine }: { requestId: string; mine: boolean }) {
  return (
    <Link
      to="/approvals"
      search={{ tab: mine ? 'mine' : undefined, id: requestId }}
      onClick={(event) => event.stopPropagation()}
      className={QUIET_LINK}
    >
      {CHANGE_COPY.seeRequest}
    </Link>
  )
}

/** **Cancel request**, then the BoQ, budget and import history catch up. */
export function CancelRequest({
  requestId,
  projectId,
  label,
  onCancelled,
  className,
}: {
  requestId: string
  projectId: string
  className?: string
  /** Which one, for screen readers, when several show: "Cancel request for Cement 42.5R". */
  label?: string
  onCancelled?: () => void
}) {
  const queryClient = useQueryClient()
  const online = useOnline()
  // The shared refresh covers the BoQ, budget and imports; this project's own reads go first.
  const cancel = useCancelRequest(() => {
    invalidateCosts(queryClient, projectId)
    onCancelled?.()
  }, BOQ_CHANGE)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      onClick={(event) => {
        // Inside a row that opens the item: this button only cancels.
        event.stopPropagation()
        cancel.mutate(requestId)
      }}
      disabled={cancel.isPending || !online}
      aria-busy={cancel.isPending || undefined}
      title={online ? undefined : APPROVAL_COPY.offline}
      className={cn('max-md:h-11', className)}
    >
      {cancel.isPending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
      {CHANGE_COPY.cancelRequest}
    </Button>
  )
}

/** The amber note on a waiting record: what waits on whom, why, and the maker's way out. */
export function PendingNote({
  line,
  change,
  detail,
  actions,
  className,
}: {
  line: string
  /** What was asked, in one line ("Rate ₦8,600 → ₦9,800 · +₦619,200"), when there is one. */
  change?: string | null
  detail: string
  actions: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label="Approval"
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-[12px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3',
        className,
      )}
    >
      <div role="status" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
        <Clock3Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-status-amber-fg" />
        <p className="min-w-0 text-[13px] leading-snug">
          <span className="font-semibold text-status-amber-fg">{line}</span>
          <br />
          {change && (
            <>
              <span className="font-medium tabular-nums">{change}</span>
              <br />
            </>
          )}
          <span className="text-muted-foreground text-xs">{detail}</span>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </section>
  )
}

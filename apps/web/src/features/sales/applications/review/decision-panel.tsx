import { Link } from '@tanstack/react-router'
import type { ApplicationDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { CheckIcon, LoaderCircleIcon, LockIcon, UserPlusIcon, XIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { SALES_TOAST } from '../../sales-toast'
import { ReviewMatches } from './review-matches'
import { newBuyerAllowed, REVIEW_COPY } from './review-words'
import type { useAccept } from './use-accept'
import { ZoneField } from './zone-field'

type Accept = ReturnType<typeof useAccept>

type Props = {
  a: ApplicationDetail
  accept: Accept
  onDecline: () => void
  onRefresh: () => void
}

/** Why someone sees no Accept: KYC is someone else's to accept. */
const KYC_TO_ACCEPT = 'Only people who handle KYC can accept applications.'
const READ_ONLY = 'Only your sales team can accept or decline applications.'

/**
 * The decision (the review's side column; on phones, above the details): the duplicate check,
 * what the server refused and what to do about it, and **Accept** / **Decline**. On phones the two
 * buttons sit in a bar at the foot of the screen.
 */
export function DecisionPanel({ a, accept, onDecline, onRefresh }: Props) {
  const r = accept.refusal
  const canAcceptNew = a.can.accept && newBuyerAllowed(a.matches)
  const alertRef = useRef<HTMLDivElement>(null)
  // On a phone the refusal can sit off-screen (or under the decision bar): say it there too.
  useEffect(() => {
    const box = alertRef.current
    if (!r || !box) return
    const rect = box.getBoundingClientRect()
    if (rect.top < 0 || rect.bottom > window.innerHeight - 140) {
      toast.error(r.message, SALES_TOAST)
    }
  }, [r])
  return (
    <section aria-label="Decision" className="flex flex-col gap-3">
      <ReviewMatches
        matches={a.matches}
        applicantName={a.applicant?.name ?? null}
        onUse={a.can.accept ? (m) => m.id && void accept.use({ id: m.id }) : null}
        using={accept.using}
        overriding={accept.overriding}
        onOverride={accept.setOverriding}
        reason={accept.reason}
        onReason={accept.setReason}
        reasonError={accept.reasonError}
        reasonRef={accept.reasonRef}
      />
      {accept.zoneNeeded && a.can.accept && a.applicant && (
        <ZoneField
          country={a.applicant.country}
          value={accept.zone}
          onChange={accept.setZone}
          error={accept.zoneError}
          selectRef={accept.zoneRef}
          disabled={accept.busy}
        />
      )}
      {r && (
        <div
          ref={alertRef}
          role="alert"
          className="flex flex-col items-start gap-2 rounded-[10px] border border-destructive/40 bg-destructive/5 p-3.5 text-[13px]"
        >
          <p className="font-semibold text-destructive">{r.message}</p>
          {r.contact?.offer === 'use' && a.can.accept && (
            <Button
              size="sm"
              onClick={() => r.contact && void accept.use(r.contact)}
              disabled={accept.busy}
              className="max-md:h-11"
            >
              <UserPlusIcon aria-hidden />
              Use {r.contact.name}
            </Button>
          )}
          {r.contact?.offer === 'open' && (
            <Button asChild size="sm" variant="outline" className="max-md:h-11">
              <Link
                to="/contacts/{-$contactId}"
                params={{ contactId: r.contact.id }}
                search={{ from: 'buyers' }}
              >
                Open {r.contact.name}
              </Link>
            </Button>
          )}
          {r.refresh && (
            <Button size="sm" variant="outline" onClick={onRefresh} className="max-md:h-11">
              {REVIEW_COPY.refresh}
            </Button>
          )}
        </div>
      )}
      {(a.can.accept || a.can.decline) && (
        <DecisionButtons
          a={a}
          accept={accept}
          canAcceptNew={canAcceptNew}
          onDecline={onDecline}
          className="max-md:hidden"
        />
      )}
      {!a.can.accept && (
        <p className="flex items-start gap-2 rounded-[10px] border bg-card p-3.5 text-[13px] text-muted-foreground">
          <LockIcon aria-hidden className="mt-px size-4 shrink-0" />
          {a.can.decline ? KYC_TO_ACCEPT : READ_ONLY}
        </p>
      )}
    </section>
  )
}

/** **Accept** (**Accept anyway** when someone matches) and **Decline**. */
export function DecisionButtons({
  a,
  accept,
  canAcceptNew,
  onDecline,
  className,
}: Omit<Props, 'onRefresh'> & { canAcceptNew: boolean; className?: string }) {
  const online = useOnline()
  // With a match, the button says what it does; its first press asks why.
  const anyway = a.matches.length > 0
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex gap-2">
        {canAcceptNew && (
          <Button
            onClick={() => void accept.accept(a.matches)}
            disabled={accept.busy || !online}
            aria-busy={accept.pending || undefined}
            className="flex-1 max-md:h-11"
          >
            {accept.pending ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <CheckIcon aria-hidden />
            )}
            {anyway ? REVIEW_COPY.acceptAnyway : REVIEW_COPY.accept}
          </Button>
        )}
        {a.can.decline && (
          <Button
            variant="outline"
            onClick={onDecline}
            disabled={accept.busy}
            className="flex-1 max-md:h-11"
          >
            <XIcon aria-hidden />
            {REVIEW_COPY.decline}
          </Button>
        )}
      </div>
      {canAcceptNew && !online && (
        <p role="status" className="text-muted-foreground text-xs">
          {REVIEW_COPY.offline}
        </p>
      )}
    </div>
  )
}

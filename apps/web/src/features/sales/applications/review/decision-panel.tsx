import { Link } from '@tanstack/react-router'
import type { ApplicationDetail } from '@vento/shared'
import { CheckIcon, LoaderCircleIcon, UserPlusIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useOnline } from '@/lib/connection'
import { cn } from '@/lib/utils'
import { ReviewMatches } from './review-matches'
import { newBuyerAllowed, REVIEW_COPY } from './review-words'
import type { useAccept } from './use-accept'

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
  return (
    <section aria-label="Decision" className="flex flex-col gap-3">
      <ReviewMatches
        matches={a.matches}
        onUse={a.can.accept ? (m) => m.id && void accept.use({ id: m.id }) : null}
        using={accept.using}
        overriding={accept.overriding}
        onOverride={accept.setOverriding}
        reason={accept.reason}
        onReason={accept.setReason}
        reasonError={accept.reasonError}
        reasonRef={accept.reasonRef}
      />
      {r && (
        <div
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
        <p className="text-[13px] text-muted-foreground">
          {a.can.decline ? KYC_TO_ACCEPT : READ_ONLY}
        </p>
      )}
    </section>
  )
}

/** **Accept** (or **Accept anyway** once asked why) and **Decline**. */
export function DecisionButtons({
  a,
  accept,
  canAcceptNew,
  onDecline,
  className,
}: Omit<Props, 'onRefresh'> & { canAcceptNew: boolean; className?: string }) {
  const online = useOnline()
  const anyway = a.matches.length > 0 && accept.overriding
  return (
    <div className={cn('flex gap-2', className)}>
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
  )
}

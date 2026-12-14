import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { AcceptApplicationOutput, ApplicationDetail } from '@vento/shared'
import { ArrowLeftIcon, FileXIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EmptyState } from '@/components/empty-state'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { isNotFound } from '@/lib/error-data'
import { can } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { applicationQuery } from '../applications-queries'
import { type ApplicationsSheet, keepList } from '../applications-search'
import { useApplicationsAddress } from '../use-applications-address'
import type { useLinkActions } from '../use-link-actions'
import { ApplicantCards } from './applicant-section'
import { DecisionButtons, DecisionPanel } from './decision-panel'
import { DeclineDialog } from './decline-dialog'
import { DonePanel } from './done-panel'
import { ReserveForBuyer } from './reserve-for-buyer'
import { ReviewHeader } from './review-header'
import { ReviewSkeleton } from './review-header-skeleton'
import { newBuyerAllowed, outcomeLine, REVIEW_COPY } from './review-words'
import { StatusPanel } from './status-panel'
import { useAccept } from './use-accept'

type Props = {
  id: string
  sheet: ApplicationsSheet | undefined
  links: ReturnType<typeof useLinkActions>
}

/**
 * An application (detail archetype; the duplicate panel from board AddLead): the header, the
 * decision beside what they told us, and **Accept** (2 taps from Home) or **Decline**. Accepted,
 * the done panel offers the buyer and, while the unit they named can be sold, Reserve.
 */
export function ApplicationReviewPage({ id, sheet, links }: Props) {
  const query = useQuery(applicationQuery(id))
  const a = query.data
  const name = a?.applicant?.name ?? a?.prospect?.name
  usePageTitle(a ? [a.number, name].filter(Boolean).join(' · ') : 'Application', {
    module: 'sales',
    recent: a !== undefined,
  })
  return (
    <div className="flex flex-col gap-5 pb-6">
      <Link
        to="/sales/applications/{-$applicationId}"
        params={{ applicationId: undefined }}
        search={keepList}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {REVIEW_COPY.back}
      </Link>
      {query.isError && !a ? (
        isNotFound(query.error) ? (
          <EmptyState icon={FileXIcon}>
            <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
              Application not found
            </h1>
            {REVIEW_COPY.notFound}
          </EmptyState>
        ) : (
          <LoadError
            message={REVIEW_COPY.loadError}
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        )
      ) : !a ? (
        <ReviewSkeleton />
      ) : (
        <Loaded a={a} sheet={sheet} links={links} onRefresh={() => void query.refetch()} />
      )}
    </div>
  )
}

type LoadedProps = Omit<Props, 'id'> & { a: ApplicationDetail; onRefresh: () => void }

function Loaded({ a, sheet, links, onRefresh }: LoadedProps) {
  const address = useApplicationsAddress()
  const canSell = can(useEffectiveAccess().permissions, 'sales', 'create')
  const [done, setDone] = useState<AcceptApplicationOutput | null>(null)
  const accept = useAccept(a, setDone)
  // The control that opened Decline or Reserve: focus goes back to it.
  const opener = useRef<HTMLElement | null>(null)
  const reserveRef = useRef<HTMLButtonElement>(null)
  const open = (next: 'decline' | 'reserve') => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    address.openReview(next)
  }
  const waiting = a.status === 'submitted' && !a.erasedAt && !done
  const accepted = done !== null || (a.status === 'accepted' && a.contactId !== null)
  const interest = done ? done.interest : a.interest
  const unit = interest?.sellable && interest.unit ? interest.unit : null
  const buyer = done
    ? { id: done.contactId, name: done.name }
    : a.contactId
      ? { id: a.contactId, name: a.applicant?.name ?? 'the buyer' }
      : null
  const canDecline = waiting && a.can.decline
  const canReserve = accepted && unit !== null && buyer !== null && canSell
  const bar = waiting && (a.can.accept || a.can.decline)

  // An overlay this person can't use here (decided meanwhile, no right): gone from the address.
  const stray = (sheet === 'decline' && !canDecline) || (sheet === 'reserve' && !canReserve)
  useEffect(() => {
    if (stray) address.dropSheet()
  }, [stray, address])

  return (
    <>
      <ReviewHeader a={a} />
      <div
        className={cn(
          'grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]',
          bar && 'max-md:pb-20',
        )}
      >
        {/* First in reading order: the decision, then what they told us. */}
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:order-2">
          {accepted && buyer ? (
            <DonePanel
              contactId={buyer.id}
              name={buyer.name}
              kycStatus={done?.kycStatus ?? null}
              interest={interest}
              outcome={done ? null : outcomeLine(a)}
              canSell={canSell}
              focus={done !== null}
              onReserve={() => open('reserve')}
              reserveRef={reserveRef}
            />
          ) : waiting ? (
            <DecisionPanel
              a={a}
              accept={accept}
              onDecline={() => open('decline')}
              onRefresh={onRefresh}
            />
          ) : (
            <StatusPanel a={a} links={links} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:order-1">
          <ApplicantCards a={a} />
        </div>
      </div>
      {bar && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <DecisionButtons
            a={a}
            accept={accept}
            canAcceptNew={a.can.accept && newBuyerAllowed(a.matches)}
            onDecline={() => open('decline')}
          />
        </div>
      )}
      {canDecline && (
        <DeclineDialog
          open={sheet === 'decline'}
          a={a}
          onClose={address.closeSheet}
          returnFocus={opener}
        />
      )}
      {canReserve && unit && buyer && (
        <ReserveForBuyer
          open={sheet === 'reserve'}
          unit={unit}
          buyer={buyer}
          onClose={address.closeSheet}
        />
      )}
    </>
  )
}

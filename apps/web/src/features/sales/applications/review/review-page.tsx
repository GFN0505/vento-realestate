import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { AcceptApplicationOutput, ApplicationDetail } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { cn } from '@vento/ui/lib/utils'
import { ArrowLeftIcon, FileXIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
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
  // Recent pages keep the number and project only: no applicant's name on the device.
  usePageTitle(a ? `${a.number} · ${a.project.name}` : 'Application', {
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
        // The list is another page: this link is never "current".
        activeOptions={{ exact: true }}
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
        <Loaded a={a} sheet={sheet} links={links} onRefresh={() => query.refetch()} />
      )}
    </div>
  )
}

type LoadedProps = Omit<Props, 'id'> & { a: ApplicationDetail; onRefresh: () => Promise<unknown> }

function Loaded({ a, sheet, links, onRefresh }: LoadedProps) {
  const address = useApplicationsAddress()
  const canSell = can(useEffectiveAccess().permissions, 'sales', 'create')
  const [done, setDone] = useState<AcceptApplicationOutput | null>(null)
  const accept = useAccept(a, setDone)
  // The control that opened Decline or Reserve: focus goes back to it.
  const opener = useRef<HTMLElement | null>(null)
  const reserveRef = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const refresh = async () => {
    await onRefresh()
    heading.current?.focus()
  }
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
  const canAcceptNew = a.can.accept && newBuyerAllowed(a.matches)
  // Only with a button in it.
  const bar = waiting && (canAcceptNew || a.can.decline)
  const hasCards = (!a.erasedAt && a.applicant !== null) || a.interest !== null

  // An overlay this person can't use here (decided meanwhile, no right): gone from the address.
  const stray = (sheet === 'decline' && !canDecline) || (sheet === 'reserve' && !canReserve)
  useEffect(() => {
    if (stray) address.dropSheet()
  }, [stray, address])

  return (
    <>
      <ReviewHeader a={a} headingRef={heading} />
      <div
        className={cn(
          'grid grid-cols-[minmax(0,1fr)] items-start gap-4',
          hasCards && 'lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]',
          bar && 'max-md:pb-24',
        )}
      >
        {/* First in reading order: the decision, then what they told us. */}
        <div
          className={cn(
            'flex min-w-0 flex-col gap-4',
            hasCards
              ? 'lg:sticky lg:top-[calc(var(--topbar-height)+1.5rem)] lg:order-2'
              : 'max-w-xl',
          )}
        >
          {accepted && buyer ? (
            <DonePanel
              contactId={buyer.id}
              name={buyer.name}
              kycStatus={done?.kycStatus ?? null}
              interest={interest}
              outcome={done ? null : outcomeLine(a)}
              canSell={canSell}
              focus={done !== null}
              scanMoved={done !== null && a.files.some((f) => f.kind === 'id_scan')}
              onReserve={() => open('reserve')}
              reserveRef={reserveRef}
            />
          ) : waiting ? (
            <DecisionPanel
              a={a}
              accept={accept}
              onDecline={() => open('decline')}
              onRefresh={() => void refresh()}
            />
          ) : (
            <StatusPanel a={a} links={links} />
          )}
        </div>
        {hasCards && (
          <div className="flex min-w-0 flex-col gap-4 lg:order-1">
            <ApplicantCards a={a} />
          </div>
        )}
      </div>
      {bar && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <DecisionButtons
            a={a}
            accept={accept}
            canAcceptNew={canAcceptNew}
            onDecline={() => open('decline')}
          />
        </div>
      )}
      {canDecline && (
        <DeclineDialog
          open={sheet === 'decline'}
          a={a}
          onClose={address.closeSheet}
          onDeclined={() => {
            opener.current = heading.current
          }}
          returnFocus={opener}
        />
      )}
      {canReserve && unit && buyer && (
        <ReserveForBuyer
          open={sheet === 'reserve'}
          unit={unit}
          buyer={buyer}
          onClose={address.closeSheet}
          returnFocus={reserveRef}
        />
      )}
    </>
  )
}

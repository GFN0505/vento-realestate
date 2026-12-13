import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { SubscriptionDetail } from '@vento/shared'
import { ArrowLeftIcon } from 'lucide-react'
import { PlanCard } from '@/features/payments/plan-card/plan-card'
import { LazyLetterTermsSheet } from '@/features/sales/letter-terms/letter-terms-lazy'
import { usePageTitle } from '@/features/shell/use-page-title'
import { subscriptionQuery } from '../subscriptions-queries'
import type { SubscriptionsSearch } from '../subscriptions-search'
import { useSubscriptionsAddress } from '../use-subscriptions-address'
import { ChecklistCard } from './checklist-card'
import { DetailSkeleton } from './detail-skeleton'
import { ExtendOfferSheet } from './extend-offer-sheet'
import { LettersCard } from './letters-card'
import { SubscriptionLoadError } from './load-error'
import { planLine } from './plan-line'
import { PriceCard } from './price-card'
import { SubscriptionHeader } from './subscription-header'
import { useLetterActions } from './use-letter-actions'

/**
 * A subscription (board SubscriptionDetail, detail archetype): the header, what it waits for,
 * the payment plan, and beside them the price and the letters. Extend offer is in the address
 * (`?sheet=extend`), so Back closes it.
 */
export function SubscriptionPage({
  id,
  sheet,
}: {
  id: string
  sheet: SubscriptionsSearch['sheet']
}) {
  const query = useQuery(subscriptionQuery(id))
  const s = query.data
  usePageTitle(s ? `${s.number} · ${s.buyer.name}` : 'Subscription', {
    module: 'sales',
    recent: s !== undefined,
  })
  return (
    <div className="flex flex-col gap-5 pb-6">
      <Link
        to="/sales/subscriptions/{-$subscriptionId}"
        params={{ subscriptionId: undefined }}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        Subscriptions
      </Link>
      {query.isError && !s ? (
        <SubscriptionLoadError
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : !s ? (
        <DetailSkeleton />
      ) : (
        <Loaded s={s} sheet={sheet} />
      )}
    </div>
  )
}

function Loaded({ s, sheet }: { s: SubscriptionDetail; sheet: SubscriptionsSearch['sheet'] }) {
  const address = useSubscriptionsAddress()
  const letters = useLetterActions(s.id, `Letter of offer · ${s.unit.number} · ${s.buyer.name}`)
  const current = s.letters.find((l) => l.status === 'issued')
  const canExtend = s.status === 'offered' && s.can.extendOffer
  // Only a letter that can go to the buyer: never one with the placeholder terms.
  const share = current && s.can.shareLetter && !current.placeholderTerms
  const onShare = share ? () => void letters.share(current.version) : null
  return (
    <>
      <SubscriptionHeader
        s={s}
        onExtend={canExtend ? address.openExtend : null}
        onShare={onShare}
        sharing={letters.busy !== null}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          {(s.status === 'offered' || s.warnings.length > 0) && <ChecklistCard s={s} />}
          <PlanCard
            money={s.money}
            schedule={s.schedule}
            planLine={planLine(s)}
            rate={s.lines.fx?.rate ?? null}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <PriceCard s={s} />
          <LettersCard s={s} onSetTerms={address.openLetterTerms} />
        </div>
      </div>
      <ExtendOfferSheet open={canExtend && sheet === 'extend'} s={s} onClose={address.closeSheet} />
      <LazyLetterTermsSheet
        open={sheet === 'letter-terms'}
        project={s.project}
        onClose={address.closeSheet}
      />
    </>
  )
}

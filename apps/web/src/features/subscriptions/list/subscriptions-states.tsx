import { useQuery } from '@tanstack/react-query'
import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { BanknoteIcon, FileSignatureIcon, KeyRoundIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { salesSettingsQuery } from '@/features/sales/units/units-queries'
import { preloadNewSubscription } from '../new/new-subscription-lazy'
import { REFUND_DUE_EMPTY, SUBSCRIPTIONS_COPY } from '../subscription-words'

export function NewSubscriptionButton({
  onClick,
  className,
}: {
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadNewSubscription}
      onFocus={preloadNewSubscription}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {SUBSCRIPTIONS_COPY.newSubscription}
    </Button>
  )
}

/**
 * The Ready to allocate chip with nothing in it: what makes a sale ready, at the organization's
 * threshold (Settings → Sales); its line waits as a skeleton until the threshold is known.
 */
function ReadyEmpty({ onClear }: { onClear: () => void }) {
  const settings = useQuery(salesSettingsQuery())
  const percent = settings.data?.allocationThresholdPercent
  return (
    <EmptyState
      icon={KeyRoundIcon}
      action={
        <Button variant="outline" onClick={onClear} className="max-md:h-11">
          Show all subscriptions
        </Button>
      }
    >
      {percent === undefined ? (
        <span className="flex flex-col items-center gap-2" aria-busy>
          <Skeleton className="h-3.5 w-64 max-w-full" />
          <Skeleton className="h-3.5 w-48 max-w-full" />
        </span>
      ) : (
        SUBSCRIPTIONS_COPY.readyEmpty(percent)
      )}
    </EmptyState>
  )
}

/** No rows: the filters matched nothing, or nothing has been sold yet. */
export function SubscriptionsEmpty({
  filtered,
  ready = false,
  refundDue = false,
  onClear,
  onNew,
}: {
  filtered: boolean
  /** Only the Ready to allocate chip is on (no search). */
  ready?: boolean
  /** Only the Refund due chip is on (no search): nothing left to pay back. */
  refundDue?: boolean
  onClear: () => void
  onNew: (() => void) | null
}) {
  if (ready) return <ReadyEmpty onClear={onClear} />
  if (refundDue) {
    return (
      <EmptyState
        icon={BanknoteIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            Show all subscriptions
          </Button>
        }
      >
        {REFUND_DUE_EMPTY}
      </EmptyState>
    )
  }
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {SUBSCRIPTIONS_COPY.clearFilters}
          </Button>
        }
      >
        {SUBSCRIPTIONS_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return (
    <EmptyState
      icon={FileSignatureIcon}
      action={onNew && <NewSubscriptionButton onClick={onNew} />}
    >
      {SUBSCRIPTIONS_COPY.empty}
    </EmptyState>
  )
}

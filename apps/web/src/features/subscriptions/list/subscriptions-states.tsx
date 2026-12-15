import { useQuery } from '@tanstack/react-query'
import { DEFAULT_ALLOCATION_THRESHOLD_PERCENT } from '@vento/shared'
import { FileSignatureIcon, KeyRoundIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { salesSettingsQuery } from '@/features/sales/units/units-queries'
import { cn } from '@/lib/utils'
import { preloadNewSubscription } from '../new/new-subscription-lazy'
import { SUBSCRIPTIONS_COPY } from '../subscription-words'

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
 * threshold (Settings → Sales; the default until it has loaded).
 */
function ReadyEmpty({ onClear }: { onClear: () => void }) {
  const settings = useQuery(salesSettingsQuery())
  const percent = settings.data?.allocationThresholdPercent ?? DEFAULT_ALLOCATION_THRESHOLD_PERCENT
  return (
    <EmptyState
      icon={KeyRoundIcon}
      action={
        <Button variant="outline" onClick={onClear} className="max-md:h-11">
          Show all subscriptions
        </Button>
      }
    >
      {SUBSCRIPTIONS_COPY.readyEmpty(percent)}
    </EmptyState>
  )
}

/** No rows: the filters matched nothing, or nothing has been sold yet. */
export function SubscriptionsEmpty({
  filtered,
  ready = false,
  onClear,
  onNew,
}: {
  filtered: boolean
  /** Only the Ready to allocate chip is on (no search). */
  ready?: boolean
  onClear: () => void
  onNew: (() => void) | null
}) {
  if (ready) return <ReadyEmpty onClear={onClear} />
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

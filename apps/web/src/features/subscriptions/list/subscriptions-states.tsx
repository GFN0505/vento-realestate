import { FileSignatureIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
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

/** No rows: the filters matched nothing, or nothing has been sold yet. */
export function SubscriptionsEmpty({
  filtered,
  onClear,
  onNew,
}: {
  filtered: boolean
  onClear: () => void
  onNew: (() => void) | null
}) {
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

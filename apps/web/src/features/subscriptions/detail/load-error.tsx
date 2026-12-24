import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { FileXIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { SUBSCRIPTIONS_COPY } from '../subscription-words'

/** Not found (another organization, out of scope, a wrong link) or couldn't load: Try again. */
export function SubscriptionLoadError(props: {
  error: unknown
  retrying: boolean
  onRetry: () => void
}) {
  if (isNotFound(props.error)) {
    return (
      <EmptyState icon={FileXIcon}>
        <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
          Subscription not found
        </h1>
        {SUBSCRIPTIONS_COPY.notFound}
      </EmptyState>
    )
  }
  return <LoadError message={SUBSCRIPTIONS_COPY.detailError} {...props} />
}

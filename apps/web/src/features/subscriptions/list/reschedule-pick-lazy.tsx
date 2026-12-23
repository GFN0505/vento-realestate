import { lazy, Suspense, useEffect } from 'react'
import { useFeature } from '@/features/availability/use-available-features'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { subscriptionsRoute } from '../subscriptions-route'
import type { SubscriptionsSearch } from '../subscriptions-search'
import { useSubscriptionsAddress } from '../use-subscriptions-address'

/* The Reschedule plan picker comes in its own chunk, only when ⌘K opens it. */

const Sheet = lazy(() =>
  import('./reschedule-pick-sheet').then((m) => ({ default: m.ReschedulePickSheet })),
)

export type ReschedulePickProps = {
  open: boolean
  onPick: (subscriptionId: string) => void
  onClose: () => void
}

/**
 * `?sheet=reschedule-pick` on the list: Sales edit with `finance` only; otherwise the address
 * drops it, as a sale's stale sheet is.
 */
export function ReschedulePick({ search }: { search: SubscriptionsSearch }) {
  const access = useEffectiveAccess()
  const allowed = useFeature('finance') && can(access.permissions, 'sales', 'edit')
  const address = useSubscriptionsAddress()
  const navigate = subscriptionsRoute.useNavigate()
  const asked = search.sheet === 'reschedule-pick'
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new address is checked
  useEffect(() => {
    if (asked && !allowed) address.dropSheet()
  }, [asked, allowed])
  if (!asked || !allowed) return null
  return (
    <Suspense fallback={null}>
      <Sheet
        open
        // The picker's entry becomes the sale's, so Back from the sale returns where ⌘K was.
        onPick={(id) =>
          void navigate({
            params: { subscriptionId: id },
            search: (prev) => ({ entity: prev.entity, project: prev.project, sheet: 'reschedule' }),
            replace: true,
          })
        }
        onClose={address.closeSheet}
      />
    </Suspense>
  )
}

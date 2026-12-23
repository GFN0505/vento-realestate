import { useOverlayHistory } from '@/lib/overlay-history'
import { subscriptionsRoute } from '../subscriptions-route'

/**
 * **Ask again** on the sale's own page: the reschedule sheet over it, filled from the expired
 * request (`?sheet=reschedule&again=<requestId>`). Opened from the page, so closing goes Back.
 */
export function useAskAgain(): (requestId: string) => void {
  const navigate = subscriptionsRoute.useNavigate()
  const overlay = useOverlayHistory()
  return (requestId) =>
    overlay.opened(
      navigate({ search: (prev) => ({ ...prev, sheet: 'reschedule', again: requestId }) }),
    )
}

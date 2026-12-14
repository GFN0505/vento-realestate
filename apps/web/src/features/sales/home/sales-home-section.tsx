import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { showsSalesQueue } from '@/features/shell/home-kpis'
import { AvailabilityPanel } from './availability-panel'
import { SalesQueue } from './sales-queue'

/**
 * The Sales home's work (spec "Role homes", Sales): the queue of applications to review beside
 * *Availability* for whoever can act on them, else *Availability* alone. Owners and admins get
 * the queue only. The queue's link is on phones the whole card, so it comes first there.
 */
export function SalesHomeSection() {
  const access = useEffectiveAccess()
  const queue = showsSalesQueue(access)
  if (access.roleKey !== 'sales') return queue ? <SalesQueue /> : null
  if (!queue) return <AvailabilityPanel />
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <SalesQueue />
      <AvailabilityPanel />
    </div>
  )
}

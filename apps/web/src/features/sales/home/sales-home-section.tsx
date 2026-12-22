import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { showsSalesQueue } from '@/features/shell/home-kpis'
import { AvailabilityPanel } from './availability-panel'
import { OverduePanel } from './overdue-panel'
import { SalesQueue } from './sales-queue'

/**
 * The Sales home's work (spec "Role homes", Sales): the queue for whoever can act on it, beside
 * *Overdue buyers* (slice 7, with payments' ageing) and *Availability*. Owners and admins get the
 * queue only. The queue's link is on phones the whole card, so it comes first there.
 */
export function SalesHomeSection() {
  const access = useEffectiveAccess()
  const queue = showsSalesQueue(access)
  if (access.roleKey !== 'sales') return queue ? <SalesQueue /> : null
  const panels = (
    <div className="flex min-w-0 flex-col gap-5">
      {access.features.has('finance') && <OverduePanel />}
      <AvailabilityPanel />
    </div>
  )
  if (!queue) return panels
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <SalesQueue />
      {panels}
    </div>
  )
}

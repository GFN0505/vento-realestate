import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { AvailabilityPanel } from './availability-panel'
import { SalesQueue } from './sales-queue'

/**
 * The Sales home's work (spec "Role homes", Sales): the queue beside *Availability* once
 * applications are available, else *Availability* alone. The queue's link is on phones the whole
 * card, so it comes first there.
 */
export function SalesHomeSection() {
  const queue = useEffectiveAccess().features.has('sales.applications')
  if (!queue) return <AvailabilityPanel />
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <SalesQueue />
      <AvailabilityPanel />
    </div>
  )
}

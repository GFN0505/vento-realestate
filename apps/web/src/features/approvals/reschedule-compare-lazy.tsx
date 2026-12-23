import { lazy, Suspense } from 'react'
import { RescheduleCompareSkeleton } from './reschedule-compare-skeleton'

/*
 * A reschedule's *Now* and *New* load in their own chunk, inside the approvals route's: only a
 * reschedule request needs them (Sales slice 8 plan §6, bundle budget).
 */

const Compare = lazy(() =>
  import('./reschedule-compare').then((m) => ({ default: m.RescheduleCompare })),
)

export function LazyRescheduleCompare({ requestId }: { requestId: string }) {
  return (
    <Suspense fallback={<RescheduleCompareSkeleton />}>
      <Compare requestId={requestId} />
    </Suspense>
  )
}

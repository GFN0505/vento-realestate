import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { landBlockersQuery } from '@/features/land/parcels-queries'
import { HomeQueue, HomeQueueSkeleton } from '@/features/shell/home-queue'
import { todayInLagos } from '@/lib/format'
import { blockerRows } from './executive-land-words'
import { LandHomeError } from './land-home-error'
import { LAND_HOME_COPY } from './land-home-words'
import { useHomeEntityId } from './use-home-entity'

const { needsAttention: title } = LAND_HOME_COPY

/**
 * The executive home's *Needs attention* (board ExecutiveHome), Land & title's part: one item
 * per parcel whose sales are blocked, oldest first, each to **Review** on the parcel's
 * Encumbrances tab. It leaves when the parcel is unblocked; nothing is ticked off.
 */
export function ExecutiveLandQueue() {
  const entityId = useHomeEntityId()
  const blockers = useQuery(landBlockersQuery(entityId))
  const data = blockers.data

  if (!data) {
    return blockers.isError ? (
      <LandHomeError
        message={LAND_HOME_COPY.blockersLoadError}
        onRetry={() => void blockers.refetch()}
        retrying={blockers.isFetching}
      />
    ) : (
      <HomeQueueSkeleton rows={2} title={title} aside={null} />
    )
  }

  return (
    <HomeQueue
      title={title}
      aside={data.total > 0 ? `${data.total} open` : null}
      empty={LAND_HOME_COPY.nothingNeedsYou}
      items={blockerRows(data.items, todayInLagos())}
      renderLink={(row, props) => (
        <Link
          to="/land/$parcelId"
          params={{ parcelId: row.parcelId }}
          search={{ tab: 'encumbrances' }}
          preload="intent"
          {...props}
        />
      )}
    />
  )
}

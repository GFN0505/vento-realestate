import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ActivityCard } from '../activity-card'
import { UNIT_ACTIVITY_PAGE_SIZE, unitActivityQuery } from '../units/units-queries'
import { useActivityLanding } from '../use-activity-landing'

/**
 * The unit's activity from the audit trail (board UnitDetail): what, who, when, before → after.
 * An Ask link (`?activity=1`) lands here once it loads.
 */
export function UnitActivity({ unitId }: { unitId: string }) {
  const [page, setPage] = useState(1)
  const query = useQuery(unitActivityQuery(unitId, page))
  useActivityLanding('unit-activity', query.data !== undefined || query.isError)
  return (
    <ActivityCard
      id="unit-activity"
      query={query}
      pages={{ page, pageSize: UNIT_ACTIVITY_PAGE_SIZE, onPage: setPage }}
    />
  )
}

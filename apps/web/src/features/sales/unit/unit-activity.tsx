import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ActivityCard } from '../activity-card'
import { UNIT_ACTIVITY_PAGE_SIZE, unitActivityQuery } from '../units/units-queries'

/** The unit's activity from the audit trail (board UnitDetail): what, who, when, before → after. */
export function UnitActivity({ unitId }: { unitId: string }) {
  const [page, setPage] = useState(1)
  const query = useQuery(unitActivityQuery(unitId, page))
  return (
    <ActivityCard
      id="unit-activity"
      query={query}
      page={page}
      pageSize={UNIT_ACTIVITY_PAGE_SIZE}
      onPage={setPage}
    />
  )
}

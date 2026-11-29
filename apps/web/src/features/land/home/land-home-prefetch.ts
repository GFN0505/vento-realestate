import type { QueryClient } from '@tanstack/react-query'
import { landBlockersQuery, landHomeQuery } from '@/features/land/parcels-queries'
import { type HomeAccess, homeKpis, showsLandSection } from '@/features/shell/home-kpis'
import { uuidParam } from '@/lib/search-params'
import { isExecutiveLand } from './land-home-role'

/**
 * Home's loader starts the land reads through this small chunk, beside the page's own code:
 * `land.home` for Land & legal and any live land tile, `land.blockers` for owners and admins.
 */
export function prefetchLandHome(
  queryClient: QueryClient,
  entity: string | undefined,
  access: HomeAccess,
): void {
  const entityId = uuidParam(entity)
  const section = showsLandSection(access)
  const executive = section && isExecutiveLand(access.roleKey)
  if ((section && !executive) || homeKpis(access, access.roleKey).some((k) => k.live)) {
    void queryClient.prefetchQuery(landHomeQuery(entityId))
  }
  if (executive) void queryClient.prefetchQuery(landBlockersQuery(entityId))
}

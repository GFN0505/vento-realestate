import type { QueryClient } from '@tanstack/react-query'
import { landBlockersQuery } from '@/features/land/parcels-queries'
import { projectsHomeQuery } from '@/features/projects/projects-queries'
import type { HomeAccess } from '@/features/shell/home-kpis'
import { canViewModule } from '@/features/shell/nav'
import { uuidParam } from '@/lib/search-params'

/** Home's loader starts *Needs attention*'s reads beside its code (the land precedent). */
export function prefetchAttention(
  queryClient: QueryClient,
  deps: { entity?: string; project?: string },
  access: HomeAccess,
): void {
  const entityId = uuidParam(deps.entity)
  const projectId = uuidParam(deps.project)
  if (canViewModule(access, 'land') && !projectId) {
    void queryClient.prefetchQuery(landBlockersQuery(entityId))
  }
  if (canViewModule(access, 'projects')) {
    void queryClient.prefetchQuery(projectsHomeQuery('executive', entityId, projectId))
  }
}

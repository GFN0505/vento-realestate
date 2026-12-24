import type { QueryClient } from '@tanstack/react-query'
import { uuidParam } from '@vento/ui/lib/search-params'
import { type HomeAccess, homeKpis, showsProjectsSection } from '@/features/shell/home-kpis'
import { projectsHomeQuery } from '../projects-queries'

/**
 * Home's loader starts `projects.home` through this small chunk, beside the page's own code:
 * the PM view for the PM's tile and section, the executive view for *Project completion* and
 * *Budget variance*.
 */
export function prefetchProjectsHome(
  queryClient: QueryClient,
  deps: { entity?: string; project?: string },
  access: HomeAccess,
): void {
  const entityId = uuidParam(deps.entity)
  const projectId = uuidParam(deps.project)
  const live = homeKpis(access, access.roleKey).map((k) => k.live)
  const section = showsProjectsSection(access)
  const pm = section && access.roleKey === 'project_manager'
  if (pm || live.includes('projects_progress')) {
    void queryClient.prefetchQuery(projectsHomeQuery('pm', entityId, projectId))
  }
  // The executives' *Budget variance* reads the same view as *Project completion*.
  if (live.includes('projects_completion') || (section && !pm)) {
    void queryClient.prefetchQuery(projectsHomeQuery('executive', entityId, projectId))
  }
}

import { getRouteApi } from '@tanstack/react-router'
import { useOverlayHistory } from '@/lib/overlay-history'
import type { ProjectSearch, ProjectSheet } from './project-search'

const route = getRouteApi('/_app/_shell/projects/$projectId')

/** The project page's moves through its address: sheets, the tab and the activity page. */
export function useProjectAddress() {
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: ProjectSearch) => ProjectSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    openSheet: (sheet: ProjectSheet, milestone?: string) =>
      overlay.opened(go((prev) => ({ ...prev, sheet, milestone }))),
    closeSheet: () =>
      overlay.close(
        () => void go((prev) => ({ ...prev, sheet: undefined, milestone: undefined }), true),
      ),
    tab: (tab: 'plan' | 'activity') =>
      void go((prev) => ({ ...prev, tab: tab === 'plan' ? undefined : tab }), true),
    activityPage: (page: number) =>
      void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
  }
}

export type ProjectAddress = ReturnType<typeof useProjectAddress>

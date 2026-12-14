import { useRouter } from '@tanstack/react-router'
import { useOverlayHistory } from '@/lib/overlay-history'
import type { ApplicationsSearch } from './applications-search'

export type OpenSendStart = { project?: string; unit?: string; type?: string; plan?: string }

/**
 * Opens **Send application form** from anywhere (Buyers, a unit's ⋯, the list): the sheet lives
 * on the Applications page's address, and closing it goes Back to where it was opened. The
 * shell's company stays; a named project replaces the shell's.
 */
export function useOpenSend() {
  const router = useRouter()
  const overlay = useOverlayHistory()
  return (start: OpenSendStart = {}) =>
    overlay.opened(
      router.navigate({
        to: '/sales/applications/{-$applicationId}',
        params: { applicationId: undefined },
        search: (prev) => {
          const was = prev as ApplicationsSearch & { entity?: string; project?: string }
          // On the list already, its filters stay behind the sheet.
          const here = router.state.location.pathname.startsWith('/sales/applications')
          return {
            ...(here && { chip: was.chip, q: was.q, sort: was.sort, dir: was.dir, page: was.page }),
            entity: was.entity,
            project: start.project ?? was.project,
            sheet: 'send' as const,
            unit: start.unit,
            type: start.type,
            plan: start.plan,
          }
        },
      }),
    )
}

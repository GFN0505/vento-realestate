import { useNavigate } from '@tanstack/react-router'
import type { ParcelDetail } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { canCreateProjects } from '@/lib/can-create-projects'
import { useOverlayHistory } from '@/lib/overlay-history'

/**
 * ⋯ **Start a project on this parcel**: New project on the projects list with this parcel and
 * its location filled in (`/projects?sheet=new&parcel=…`). Only with Projects available and
 * Projects create, and never on an archived parcel or one of an archived company (an archived
 * parcel can't be linked). Opened as an overlay of this page, so closing the sheet comes back
 * here. Nothing of Projects' code is imported: it loads with the projects route.
 */
export function useStartProject(parcel: ParcelDetail): (() => void) | null {
  const access = useEffectiveAccess()
  const me = useMe()
  const navigate = useNavigate()
  const overlay = useOverlayHistory()
  const allowed =
    parcel.readOnly === null &&
    canViewModule(access, 'projects') &&
    canCreateProjects(access.permissions, me)
  if (!allowed) return null
  return () =>
    overlay.opened(
      navigate({
        to: '/projects',
        search: (prev) => ({
          entity: (prev as { entity?: string }).entity,
          sheet: 'new',
          parcel: parcel.id,
        }),
      }),
    )
}

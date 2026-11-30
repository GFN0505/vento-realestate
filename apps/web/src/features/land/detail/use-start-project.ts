import { useNavigate } from '@tanstack/react-router'
import type { ParcelDetail } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'

/**
 * ⋯ **Start a project on this parcel**: New project on the projects list with this parcel and
 * its location filled in (`/projects?sheet=new&parcel=…`). Only with Projects available and
 * Projects create, and never on an archived parcel or one of an archived company (an archived
 * parcel can't be linked). Opened as an overlay of this page, so closing the sheet comes back
 * here. Nothing of Projects' code is imported: it loads with the projects route.
 */
export function useStartProject(parcel: ParcelDetail): (() => void) | null {
  const access = useEffectiveAccess()
  const navigate = useNavigate()
  const overlay = useOverlayHistory()
  const allowed =
    parcel.readOnly === null &&
    canViewModule(access, 'projects') &&
    can(access.permissions, 'projects', 'create')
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

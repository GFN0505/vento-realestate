import { Link } from '@tanstack/react-router'
import type { UnitDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  SendIcon,
} from 'lucide-react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { useOpenSend } from '../applications/use-open-send'
import { useRelease } from '../units/use-release'
import { useArchiveUnit } from './unit-actions'
import { preloadEditUnit } from './unit-sheet-lazy'

/**
 * A unit's actions (the sheet's footer and the unit's page): **Release for sale** or **Hold back**
 * (Undo), **Edit**, ⋯ Send application form (an available unit, slice 4), Archive or Restore,
 * and on the sheet **Open unit**.
 */
export function UnitActionsBar({
  unit,
  onEdit,
  openLink = false,
}: {
  unit: UnitDetail
  onEdit: (id: string) => void
  openLink?: boolean
}) {
  const online = useOnline()
  const release = useRelease()
  const archive = useArchiveUnit(unit)
  const releasable = unit.can.release && unit.status === 'not_released'
  const holdable = unit.can.holdBack && unit.status === 'available'
  const access = useEffectiveAccess()
  const openSend = useOpenSend()
  // Only a unit the form can offer (the price sheet's rule): priced and not on blocked land.
  const sendable =
    unit.status === 'available' &&
    unit.listPrice !== null &&
    !unit.blocked &&
    unit.readOnly === null &&
    access.features.has('sales.applications') &&
    can(access.permissions, 'sales', 'create')
  const menu = unit.can.archive || unit.can.restore || sendable
  const viewOnly = !menu && !unit.can.edit && !releasable && !holdable
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {openLink && (
        <Link
          to="/sales/units/$unitId"
          params={{ unitId: unit.id }}
          preload="intent"
          className="mr-auto inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3"
        >
          Open unit
        </Link>
      )}
      {viewOnly && <span className="text-[13px] text-muted-foreground">You can view units</span>}
      {menu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="More actions"
              className="max-md:size-11"
            >
              <EllipsisIcon aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            {sendable && (
              <DropdownMenuItem
                onSelect={() => openSend({ project: unit.project.id, unit: unit.id })}
                className="max-md:min-h-11"
              >
                <SendIcon aria-hidden />
                Send application form
              </DropdownMenuItem>
            )}
            {unit.can.archive && (
              <DropdownMenuItem
                variant="destructive"
                disabled={archive.busy || !online}
                onSelect={() => void archive.archive()}
                className="max-md:min-h-11"
              >
                <ArchiveIcon aria-hidden />
                Archive unit
              </DropdownMenuItem>
            )}
            {unit.can.restore && (
              <DropdownMenuItem
                disabled={archive.busy || !online}
                onSelect={() => void archive.restore()}
                className="max-md:min-h-11"
              >
                <ArchiveRestoreIcon aria-hidden />
                Restore unit
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {unit.can.edit && (
        <Button
          variant="outline"
          onClick={() => onEdit(unit.id)}
          onPointerEnter={preloadEditUnit}
          onFocus={preloadEditUnit}
          className="max-md:h-11"
        >
          Edit
        </Button>
      )}
      {(releasable || holdable) && (
        <Button
          variant={releasable ? 'default' : 'outline'}
          disabled={release.pending || !online}
          aria-busy={release.pending || undefined}
          onClick={() => void release.run([unit], releasable)}
          className={cn('max-md:h-11', releasable && 'max-md:flex-1')}
        >
          {release.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {releasable ? 'Release for sale' : 'Hold back'}
        </Button>
      )}
    </div>
  )
}

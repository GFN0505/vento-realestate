import {
  ArchiveIcon,
  EllipsisIcon,
  FolderPlusIcon,
  GavelIcon,
  ListChecksIcon,
  MapPinnedIcon,
  PencilIcon,
  UploadIcon,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type LazyMenuProps, useAutoFocus } from '@/components/ui/lazy-menu'
import { ENCUMBRANCE_COPY } from '../encumbrance-words'
import { LAND_COPY } from '../land-words'
import { DETAIL_COPY } from './detail-words'
import { menuTrigger } from './menu-trigger'

/** Each action is null when the viewer can't take it. */
export type ParcelMenuActions = {
  upload: (() => void) | null
  editParcel: (() => void) | null
  editStages: (() => void) | null
  addEncumbrance: (() => void) | null
  /** Edit boundary, or Add boundary when there's none (slice 3). */
  boundary: { label: string; run: () => void } | null
  /** Projects slice 1: New project with this parcel and its location filled in. */
  startProject: (() => void) | null
  archive: (() => void) | null
  /** "Clear the caveat first": Archive shows, disabled, while one is active. */
  archiveBlocked: string | null
}

/** The header's ⋯ menu, loaded when someone heads for it (Radix stays out of the page chunk). */
export function ParcelMenu({
  defaultOpen,
  autoFocus,
  actions,
}: LazyMenuProps & { actions: ParcelMenuActions }) {
  const trigger = useAutoFocus<HTMLButtonElement>(autoFocus)
  const {
    upload,
    editParcel,
    editStages,
    boundary,
    addEncumbrance,
    startProject,
    archive,
    archiveBlocked,
  } = actions
  const before = upload || editParcel || editStages || boundary
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger ref={trigger} aria-label="More actions" className={menuTrigger}>
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {upload && (
          // Desktop: the vault card has its own Upload document; phones, the sticky bar.
          <DropdownMenuItem onSelect={upload} className="max-md:min-h-11">
            <UploadIcon aria-hidden />
            {DETAIL_COPY.uploadDocument}
          </DropdownMenuItem>
        )}
        {upload && (editParcel || editStages || boundary) && <DropdownMenuSeparator />}
        {editParcel && (
          <DropdownMenuItem onSelect={editParcel} className="max-md:min-h-11">
            <PencilIcon aria-hidden />
            {LAND_COPY.editParcel}
          </DropdownMenuItem>
        )}
        {editStages && (
          <DropdownMenuItem onSelect={editStages} className="max-md:min-h-11">
            <ListChecksIcon aria-hidden />
            {DETAIL_COPY.editStages}
          </DropdownMenuItem>
        )}
        {boundary && (
          <DropdownMenuItem onSelect={boundary.run} className="max-md:min-h-11">
            <MapPinnedIcon aria-hidden />
            {boundary.label}
          </DropdownMenuItem>
        )}
        {addEncumbrance && before && <DropdownMenuSeparator />}
        {addEncumbrance && (
          <DropdownMenuItem onSelect={addEncumbrance} className="max-md:min-h-11">
            <GavelIcon aria-hidden />
            {ENCUMBRANCE_COPY.add}
          </DropdownMenuItem>
        )}
        {startProject && (before || addEncumbrance) && <DropdownMenuSeparator />}
        {startProject && (
          <DropdownMenuItem onSelect={startProject} className="max-md:min-h-11">
            <FolderPlusIcon aria-hidden />
            {DETAIL_COPY.startProject}
          </DropdownMenuItem>
        )}
        {archive && (before || addEncumbrance || startProject) && <DropdownMenuSeparator />}
        {archive && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={archive}
            disabled={archiveBlocked !== null}
            className="max-md:min-h-11"
          >
            <ArchiveIcon aria-hidden />
            <span className="flex flex-col">
              Archive parcel
              {archiveBlocked && (
                <span className="font-normal text-muted-foreground text-xs">{archiveBlocked}</span>
              )}
            </span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

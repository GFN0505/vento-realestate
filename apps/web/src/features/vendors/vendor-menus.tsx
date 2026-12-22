import { ArchiveIcon, DownloadIcon, EllipsisIcon, Trash2Icon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type LazyMenuProps, useAutoFocus } from '@/components/ui/lazy-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { rowMenuTrigger } from './vendor-row-trigger'

/*
 * The profile's ⋯ menus, loaded when someone heads for one (Radix stays out of the page's chunk
 * and its preload list in Home's first load).
 */

export type VendorMenuActions = {
  archive: () => void
  archiving: boolean
}

export function VendorMenu({
  defaultOpen,
  autoFocus,
  actions,
}: LazyMenuProps & { actions: VendorMenuActions }) {
  const trigger = useAutoFocus<HTMLButtonElement>(autoFocus)
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger ref={trigger} aria-label="More actions" className={menuTrigger}>
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem
          variant="destructive"
          onSelect={actions.archive}
          disabled={actions.archiving}
          className="max-md:min-h-11"
        >
          <ArchiveIcon aria-hidden />
          Archive vendor
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export type RegistrationMenuActions = {
  label: string
  download: () => void
  remove: (() => void) | null
}

export function RegistrationMenu({
  defaultOpen,
  autoFocus,
  actions,
}: LazyMenuProps & { actions: RegistrationMenuActions }) {
  const trigger = useAutoFocus<HTMLButtonElement>(autoFocus)
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger ref={trigger} aria-label={actions.label} className={rowMenuTrigger}>
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onSelect={actions.download} className="max-md:min-h-11">
          <DownloadIcon aria-hidden />
          Download certificate
        </DropdownMenuItem>
        {actions.remove && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={actions.remove}
            className="max-md:min-h-11"
          >
            <Trash2Icon aria-hidden />
            Remove registration
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

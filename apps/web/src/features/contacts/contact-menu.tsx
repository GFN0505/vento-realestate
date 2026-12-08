import { ArchiveIcon, EllipsisIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type LazyMenuProps, useAutoFocus } from '@/components/ui/lazy-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'

/* The profile's ⋯ menu, loaded when someone heads for it (Radix stays out of the page's chunk). */

export type ContactMenuActions = { archive: () => void; archiving: boolean }

export function ContactMenu({
  defaultOpen,
  autoFocus,
  actions,
}: LazyMenuProps & { actions: ContactMenuActions }) {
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
          Archive buyer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

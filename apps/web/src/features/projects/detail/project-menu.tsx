import { Link } from '@tanstack/react-router'
import type { NextStatus } from '@vento/shared'
import {
  ArchiveIcon,
  EllipsisIcon,
  FlagIcon,
  ListChecksIcon,
  NotebookPenIcon,
  PencilIcon,
  PlusIcon,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type LazyMenuProps, useAutoFocus } from '@/components/ui/lazy-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { PROJECTS_COPY } from '../project-words'

/** Each action is null when the viewer can't take it. */
export type ProjectMenuActions = {
  edit: (() => void) | null
  phases: (() => void) | null
  milestone: (() => void) | null
  statuses: readonly NextStatus[]
  onStatus: ((next: NextStatus) => void) | null
  archive: (() => void) | null
  /** The project's id for **Add diary entry** (the quick-entry page), when the viewer may. */
  diary: string | null
}

/** The header's ⋯ menu, loaded when someone heads for it (Radix stays out of the page chunk). */
export function ProjectMenu({
  defaultOpen,
  autoFocus,
  actions,
}: LazyMenuProps & { actions: ProjectMenuActions }) {
  const trigger = useAutoFocus<HTMLButtonElement>(autoFocus)
  const { edit, phases, milestone, statuses, onStatus, archive, diary } = actions
  const item = 'max-md:min-h-11'
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger ref={trigger} aria-label="More actions" className={menuTrigger}>
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {diary && (
          <DropdownMenuItem asChild className={item}>
            <Link to="/diary/new" search={(prev) => ({ ...prev, project: diary })}>
              <NotebookPenIcon aria-hidden />
              Add diary entry
            </Link>
          </DropdownMenuItem>
        )}
        {edit && (
          <DropdownMenuItem onSelect={edit} className={item}>
            <PencilIcon aria-hidden />
            {PROJECTS_COPY.editProject}
          </DropdownMenuItem>
        )}
        {phases && (
          <DropdownMenuItem onSelect={phases} className={item}>
            <ListChecksIcon aria-hidden />
            {PROJECTS_COPY.editPhases}
          </DropdownMenuItem>
        )}
        {milestone && (
          <DropdownMenuItem onSelect={milestone} className={item}>
            <PlusIcon aria-hidden />
            {PROJECTS_COPY.addMilestone}
          </DropdownMenuItem>
        )}
        {onStatus && statuses.length > 0 && <DropdownMenuSeparator />}
        {onStatus &&
          statuses.map((s) => (
            <DropdownMenuItem key={s.status} onSelect={() => onStatus(s)} className={item}>
              <FlagIcon aria-hidden />
              {s.label}
            </DropdownMenuItem>
          ))}
        {archive && <DropdownMenuSeparator />}
        {archive && (
          <DropdownMenuItem variant="destructive" onSelect={archive} className={item}>
            <ArchiveIcon aria-hidden />
            Archive project
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

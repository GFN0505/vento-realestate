import type { ProjectDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { LazyMenu, type LazyMenuProps } from '@vento/ui/ui/lazy-menu'
import {
  ArchiveRestoreIcon,
  EllipsisIcon,
  FlagIcon,
  LoaderCircleIcon,
  TrendingUpIcon,
} from 'lucide-react'
import { type ComponentType, useCallback, useRef } from 'react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import {
  PROJECTS_COPY,
  placeLine,
  projectBadge,
  projectTypeLabel,
  scheduleChip,
  showsSchedule,
} from '../project-words'
import type { PrimaryAction, ProjectAbilities } from './project-abilities'
import { ProjectFacts } from './project-facts'
import type { ProjectMenuActions } from './project-menu'

type Props = {
  project: ProjectDetail
  abilities: ProjectAbilities
  primary: PrimaryAction
  onPrimary: () => void
  onRestore: () => void
  restoring: boolean
  menu: ProjectMenuActions
  onIntent: () => void
  /** The Site diary and Issues tabs: the facts are one line on phones. */
  compactFacts?: boolean
  /** Purchasing is on: the facts show Budget used and Committed. */
  purchasing?: boolean
}

/**
 * The project's header (board ProjectDetail): name, status and schedule first; then where, what
 * and whose; one primary action that follows the status (Mark approved, Start construction, then
 * **Update progress**, a spec departure from "Update milestone") and ⋯. Then the facts.
 */
export function ProjectHeader({
  project,
  abilities,
  primary,
  onPrimary,
  onRestore,
  restoring,
  menu,
  onIntent,
  compactFacts,
  purchasing,
}: Props) {
  const badge = projectBadge(project)
  const schedule = showsSchedule(project) ? scheduleChip(project.schedule) : null
  const latest = useRef(menu)
  latest.current = menu
  const loadMenu = useCallback(
    () =>
      import('./project-menu').then(
        (m): ComponentType<LazyMenuProps> =>
          (props) => <m.ProjectMenu {...props} actions={latest.current} />,
      ),
    [],
  )
  const hasMenu =
    Boolean(
      menu.edit ||
        menu.phases ||
        menu.milestone ||
        menu.archive ||
        menu.diary ||
        menu.request ||
        menu.raisePo,
    ) ||
    (menu.onStatus !== null && menu.statuses.length > 0)
  const where = [
    placeLine(project.location),
    project.entity.name,
    projectTypeLabel(project),
    project.manager && `PM ${project.manager.name}`,
  ].filter((part): part is string => Boolean(part))
  // Someone who can only look gets a word where the actions would be, not an empty corner.
  const viewOnly = project.readOnly === null && !primary && !hasMenu

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              tabIndex={-1}
              className="font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
            >
              {project.name}
            </h1>
            {/* Phones: the badges always take their own row under the title (U16). */}
            <span className="flex flex-wrap items-center gap-2.5 max-sm:basis-full">
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
              {schedule && <StatusBadge tone={schedule.tone}>{schedule.label}</StatusBadge>}
            </span>
          </div>
          {/* Each part stays whole and keeps its "·", so a line never starts with one. */}
          <p className="text-[13px] text-muted-foreground">
            {where.map((part, i) => (
              <span key={part}>
                <span className="whitespace-nowrap">
                  {part}
                  {i < where.length - 1 && ' ·'}
                </span>{' '}
              </span>
            ))}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {abilities.restore && (
            <Button
              variant="outline"
              onClick={onRestore}
              disabled={restoring}
              className="max-md:h-11"
            >
              {restoring ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <ArchiveRestoreIcon aria-hidden />
              )}
              Restore project
            </Button>
          )}
          {primary && (
            <Button
              onClick={onPrimary}
              onPointerEnter={primary.kind === 'progress' ? onIntent : undefined}
              onFocus={primary.kind === 'progress' ? onIntent : undefined}
              className="max-md:hidden"
            >
              {primary.kind === 'progress' ? (
                <TrendingUpIcon aria-hidden />
              ) : (
                <FlagIcon aria-hidden />
              )}
              {primary.kind === 'progress' ? PROJECTS_COPY.updateProgress : primary.next.label}
            </Button>
          )}
          {hasMenu && (
            <LazyMenu load={loadMenu} className={menuTrigger} label="More actions">
              <EllipsisIcon aria-hidden className="size-4" />
            </LazyMenu>
          )}
          {viewOnly && (
            <p className="max-w-64 text-[13px] text-muted-foreground">{PROJECTS_COPY.viewOnly}</p>
          )}
        </div>
      </header>
      <ProjectFacts project={project} compact={compactFacts} purchasing={purchasing} />
    </>
  )
}

import { Link } from '@tanstack/react-router'
import type { ProjectRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { ChevronRightIcon } from 'lucide-react'
import { compactNaira, isPositive } from './costs/money-words'
import { NextMilestone } from './next-milestone'
import { ProgressBar } from './progress-bar'
import { placeLine, projectBadge, scheduleChip, showsSchedule } from './project-words'

/**
 * Phones (board ProjectsMobile): one card per project. Name and status; the budget (slice 3),
 * company and place; the
 * phase and progress bar; then the next milestone. A tap opens it (preloaded on touch).
 */
export function ProjectsCards({ rows, today }: { rows: readonly ProjectRow[]; today: string }) {
  return (
    <ul aria-label="Projects" className="flex flex-col gap-2">
      {rows.map((project) => {
        const badge = showsSchedule(project)
          ? scheduleChip(project.schedule)
          : projectBadge(project)
        // "Behind · 12 days" already says how late the milestone is: no second "12 days late".
        const saysLate =
          showsSchedule(project) &&
          project.schedule.behind &&
          project.nextMilestone?.status === 'late'
        return (
          <li key={project.id}>
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              preload="intent"
              className="flex w-full items-center gap-3 rounded-[14px] border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold text-[14px]">{project.name}</span>
                  <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </span>
                <span className="truncate text-muted-foreground text-xs">
                  {project.budget && isPositive(project.budget) && (
                    <span className="font-medium text-foreground tabular-nums">
                      {compactNaira(project.budget)} ·{' '}
                    </span>
                  )}
                  {project.entity.name} · {placeLine(project.location)}
                </span>
                <ProgressBar project={project} />
                <NextMilestone project={project} today={today} badge={!saysLate} />
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

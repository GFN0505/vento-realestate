import { Link } from '@tanstack/react-router'
import type { ProjectsHome } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { HomePanel, HomePanelNote } from '@/features/shell/home-panel'
import { milestoneBadge, shortDate } from '../project-words'
import { PROJECTS_HOME_COPY } from './projects-home-words'

type Upcoming = NonNullable<ProjectsHome['pm']>['upcoming']

/**
 * *Milestones next 30 days* (spec "Role homes", PM panel): milestone, project and date, late
 * ones first in amber; each opens its project. Up to 8.
 */
export function MilestonesPanel({ items, today }: { items: Upcoming; today: string }) {
  return (
    <HomePanel title={PROJECTS_HOME_COPY.milestonesTitle} flush>
      {items.length === 0 ? (
        <div className="px-4 py-4 sm:px-5">
          <HomePanelNote>{PROJECTS_HOME_COPY.milestonesEmpty}</HomePanelNote>
        </div>
      ) : (
        <ul className="divide-y">
          {items.map((m) => {
            const badge = milestoneBadge({ status: m.status, daysLate: null })
            return (
              <li key={m.milestoneId}>
                <Link
                  to="/projects/$projectId"
                  params={{ projectId: m.projectId }}
                  preload="intent"
                  className="flex min-h-[52px] items-center gap-3 px-4 py-2.5 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium text-[13px]">{m.name}</span>
                    <span className="truncate text-muted-foreground text-xs">{m.projectName}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="font-medium text-xs tabular-nums">
                      {shortDate(m.forecastOn, today)}
                    </span>
                    {m.status !== 'scheduled' && (
                      <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    )}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </HomePanel>
  )
}

export function MilestonesSkeleton() {
  return (
    <HomePanel title={PROJECTS_HOME_COPY.milestonesTitle}>
      <div aria-hidden className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-3 w-12" />
          </div>
        ))}
      </div>
    </HomePanel>
  )
}

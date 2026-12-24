import { Link, useNavigate } from '@tanstack/react-router'
import type { ProjectRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { compactNaira, isPositive, naira } from './costs/money-words'
import { NextMilestone } from './next-milestone'
import { ProgressBar } from './progress-bar'
import { placeLine, projectBadge, projectTypeLabel } from './project-words'
import { sortDir } from './projects-list-input'
import type { ProjectsSearch, ProjectsSort } from './projects-search'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[64px] px-3 align-middle first:pl-5 last:pr-5'
const INTERACTIVE = 'button, a, input'

type Props = {
  rows: readonly ProjectRow[]
  search: ProjectsSearch
  today: string
  onSort: (column: ProjectsSort) => void
}

/**
 * Projects (board Projects): Project · Company · Progress · Budget (with BoQ and budget) · Next
 * milestone · PM (from 1280 px) · Status. The Sales column arrives with Sales. The whole row opens the project;
 * its name is the link (preloaded on hover) and keyboard target.
 */
export function ProjectsTable({ rows, search, today, onSort }: Props) {
  const navigate = useNavigate()
  const sort = search.sort ?? 'updated'
  const dir = sortDir(search)
  // Slice 3: the server sends `budget` only where BoQ and budget are available.
  const budget = rows.some((r) => r.budget !== null)
  const sortable = (column: ProjectsSort, label: string) => (
    <th
      scope="col"
      aria-sort={sort === column ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={th}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          'inline-flex items-center gap-1 rounded-sm uppercase tracking-[0.04em] outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
          sort === column && 'text-foreground',
        )}
      >
        {label}
        {dir === 'asc' ? (
          <ArrowUpIcon aria-hidden className={cn('size-3', sort !== column && 'invisible')} />
        ) : (
          <ArrowDownIcon aria-hidden className={cn('size-3', sort !== column && 'invisible')} />
        )}
      </button>
    </th>
  )

  return (
    <div className="overflow-hidden rounded-[10px] border bg-card">
      <table className="w-full table-fixed text-[13px]">
        <caption className="sr-only">Projects</caption>
        <colgroup>
          {/* Status is sized for its longest badge ("In construction"). Below 1280 px the PM
              column goes (it's on the project's page), and the others share its room. */}
          <col className={budget ? 'w-[22%] xl:w-[20%]' : 'w-[24%] xl:w-[22%]'} />
          <col className={budget ? 'w-[14%] xl:w-[13%]' : 'w-[16%] xl:w-[15%]'} />
          <col className={budget ? 'w-[16%]' : 'w-[18%]'} />
          {budget && <col className="w-[10%] xl:w-[9%]" />}
          <col className={budget ? 'w-[20%] xl:w-[18%]' : 'w-[22%] xl:w-[21%]'} />
          <col className="hidden xl:table-column xl:w-[11%]" />
          <col className={budget ? 'w-[18%] xl:w-[13%]' : 'w-[20%] xl:w-[13%]'} />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            {sortable('name', 'Project')}
            <th scope="col" className={th}>
              Company
            </th>
            {sortable('progress', 'Progress')}
            {budget && (
              <th scope="col" className={cn(th, 'text-right')}>
                Budget
              </th>
            )}
            <th scope="col" className={th}>
              Next milestone
            </th>
            <th scope="col" className={cn(th, 'max-xl:hidden')}>
              PM
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((project) => {
            const badge = projectBadge(project)
            return (
              <tr
                key={project.id}
                onClick={(event) => {
                  if ((event.target as Element).closest(INTERACTIVE)) return
                  void navigate({ to: '/projects/$projectId', params: { projectId: project.id } })
                }}
                className="cursor-pointer transition-colors hover:bg-muted/50"
              >
                <td className={td}>
                  <div className="flex min-w-0 flex-col">
                    <Link
                      to="/projects/$projectId"
                      params={{ projectId: project.id }}
                      preload="intent"
                      title={project.name}
                      className="truncate rounded-sm font-semibold outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {project.name}
                    </Link>
                    <span className="truncate text-muted-foreground text-xs">
                      {projectTypeLabel(project)} · {placeLine(project.location)}
                    </span>
                  </div>
                </td>
                <td className={td}>
                  <span className="line-clamp-2" title={project.entity.name}>
                    {project.entity.name}
                  </span>
                </td>
                <td className={td}>
                  <ProgressBar project={project} />
                </td>
                {budget && (
                  <td
                    className={cn(td, 'text-right font-medium tabular-nums')}
                    title={
                      project.budget && isPositive(project.budget)
                        ? naira(project.budget)
                        : undefined
                    }
                  >
                    {project.budget && isPositive(project.budget) ? (
                      compactNaira(project.budget)
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                )}
                <td className={td}>
                  <NextMilestone project={project} today={today} />
                </td>
                <td className={cn(td, 'truncate max-xl:hidden')} title={project.manager?.name}>
                  {project.manager?.name ?? <span className="text-muted-foreground">—</span>}
                </td>
                <td className={cn(td, 'pr-4 pl-2')}>
                  <StatusBadge tone={badge.tone} className="whitespace-nowrap">
                    {badge.label}
                  </StatusBadge>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

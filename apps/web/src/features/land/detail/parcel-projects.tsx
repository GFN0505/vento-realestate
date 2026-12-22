import { Link } from '@tanstack/react-router'
import { OPEN_PROJECT_STATUSES, type ParcelDetail, type ProjectStatus } from '@vento/shared'
import { Fragment } from 'react'
import { DETAIL_COPY, hiddenProjectsText } from './detail-words'

const OPEN: readonly ProjectStatus[] = OPEN_PROJECT_STATUSES

const linkClass =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

/**
 * Beside the status: "In development · Victoria Gardens Phase 2", from the parcel's project
 * links (`in_development` is never stored; spec question 5). Only open projects (planning,
 * approved, in construction) count as development; projects in companies the viewer can't see
 * are counted, never named. Nothing when no project is built on it.
 */
export function ParcelProjects({
  parcel,
}: {
  parcel: Pick<ParcelDetail, 'projects' | 'hiddenProjects'>
}) {
  const open = (parcel.projects ?? []).filter((p) => OPEN.includes(p.status))
  const hidden = parcel.hiddenProjects ?? 0
  if (open.length === 0 && hidden === 0) return null
  if (open.length === 0) {
    return (
      <span className="text-[13px] text-muted-foreground">{hiddenProjectsText(hidden, false)}</span>
    )
  }
  return (
    <span className="text-[13px] text-muted-foreground">
      {DETAIL_COPY.inDevelopment} ·{' '}
      {open.map((project, i) => (
        <Fragment key={project.id}>
          {i > 0 && ', '}
          <Link
            to="/projects/$projectId"
            params={{ projectId: project.id }}
            search={(prev) => ({ entity: (prev as { entity?: string }).entity })}
            preload="intent"
            className={linkClass}
          >
            {project.name}
          </Link>
        </Fragment>
      ))}
      {hidden > 0 && ` ${hiddenProjectsText(hidden, true)}`}
    </span>
  )
}

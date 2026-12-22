import type { ProjectsHome } from '@vento/shared'
import { type Figure, ProjectsStatTile, type TileProps } from './home-tile'
import { issuesDetail, PROJECTS_HOME_COPY } from './projects-home-words'

function issues(home: ProjectsHome): Figure | null | 'unavailable' {
  const i = home.pm?.issues
  if (i === null) return 'unavailable'
  if (!i || !home.hasProjects) return null
  if (i.open === 0) return { value: '0', detail: PROJECTS_HOME_COPY.noIssues, still: true }
  const safety = i.byType.safety > 0 ? 'font-medium text-status-rose-fg' : undefined
  const value = String(i.open)
  const detail = <span className={safety}>{issuesDetail(i.byType)}</span>
  // One project in view: its Issues tab, on Open. Several: the Site diary's Issues chip (the
  // feed can't narrow to open issues; there's no cross-project issues list in this slice).
  const one = home.pm?.progress.count === 1 ? home.pm.progress.focus : null
  return one
    ? { value, detail, projectId: one.id, tab: 'issues' }
    : { value, detail, diary: { filter: 'issues' } }
}

/**
 * Open issues (spec "Role homes", PM tile 4): the count and "1 safety, 2 quality"; opens them,
 * on the project's Issues tab when there's one project in view.
 */
export function IssuesTile(props: TileProps) {
  return <ProjectsStatTile {...props} view="pm" figure={issues} />
}

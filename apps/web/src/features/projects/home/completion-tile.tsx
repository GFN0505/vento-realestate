import type { ProjectsHome } from '@vento/shared'
import { percentText } from '../project-words'
import { type Figure, ProjectsStatTile, type TileProps } from './home-tile'
import { completionDetail } from './projects-home-words'

function completion(home: ProjectsHome): Figure | null {
  const c = home.executive?.completion
  if (!c?.percent) return null
  return {
    value: percentText(c.percent),
    detail: (
      <span className={c.behind > 0 ? 'font-medium text-status-amber-fg' : undefined}>
        {completionDetail(c.active, c.behind)}
      </span>
    ),
    behind: c.behind > 0,
  }
}

/**
 * Project completion (spec question 16, the MD's first tile): the mean progress of open and
 * completed projects in view, how many are active and how many behind plan.
 */
export function CompletionTile(props: TileProps) {
  return <ProjectsStatTile {...props} view="executive" figure={completion} />
}

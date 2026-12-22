import type { ProjectsHome } from '@vento/shared'
import { percentText } from '../project-words'
import { type Figure, ProjectsStatTile, type TileProps } from './home-tile'
import { completionDetail } from './projects-home-words'

const WEIGHTED = "Weighted by each project's budget"

function completion(home: ProjectsHome): Figure | null {
  const c = home.executive?.completion
  if (!c?.percent) return null
  const weighted = c.weightedBy === 'budget'
  return {
    // Slice 3 (question 6): weighted by each project's budget once any project has a BoQ.
    value: weighted ? (
      <span title={WEIGHTED}>
        {percentText(c.percent)}
        <span className="sr-only">, {WEIGHTED.toLowerCase()}</span>
      </span>
    ) : (
      percentText(c.percent)
    ),
    detail: (
      <span className={c.behind > 0 ? 'font-medium text-status-amber-fg' : undefined}>
        {completionDetail(c.active, c.behind)}
      </span>
    ),
    behind: c.behind > 0,
  }
}

/**
 * Project completion (spec question 16, the MD's first tile): progress of open and completed
 * projects in view, weighted by budget once there are BoQs (decision 0034), how many are active
 * and how many behind plan.
 */
export function CompletionTile(props: TileProps) {
  return <ProjectsStatTile {...props} view="executive" figure={completion} />
}

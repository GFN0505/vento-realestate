import type { ProjectsHome } from '@vento/shared'
import { percentText } from '../project-words'
import { type Figure, ProjectsStatTile, type TileProps } from './home-tile'
import { behindOfText, progressDetail } from './projects-home-words'

function progress(home: ProjectsHome): Figure | null {
  const p = home.pm?.progress
  const focus = p?.focus
  if (!p || !focus) return null
  const behind = focus.behind ? 'font-medium text-status-amber-fg' : undefined
  if (p.count <= 1) {
    return {
      value: percentText(focus.progressPercent),
      detail: <span className={behind}>{progressDetail(focus)}</span>,
      projectId: focus.id,
    }
  }
  return {
    value: percentText(focus.progressPercent),
    detail: (
      <span className="flex min-w-0 flex-col">
        <span className="truncate" title={focus.name}>
          {focus.name}
        </span>
        <span className={p.behind > 0 ? 'font-medium text-status-amber-fg' : undefined}>
          {behindOfText(p.behind, p.count)}
        </span>
      </span>
    ),
    behind: p.behind > 0,
  }
}

/**
 * Project progress (spec "Role homes", PM tile 1): one project's % against its plan ("46% ·
 * Plan 52% · 12 days behind"); with several, the furthest behind and how many are behind.
 */
export function ProgressTile(props: TileProps) {
  return <ProjectsStatTile {...props} view="pm" figure={progress} />
}

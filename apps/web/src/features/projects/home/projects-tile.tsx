import type { LiveKpi } from '@/features/shell/home-kpis'
import { CompletionTile } from './completion-tile'
import type { TileProps } from './home-tile'
import { IssuesTile } from './issues-tile'
import { OnSiteTile } from './on-site-tile'
import { ProgressTile } from './progress-tile'

/** Home's live Projects numbers, picked inside the lazy chunk so Home's first load stays put. */
export function ProjectsTile({ live, ...props }: TileProps & { live: LiveKpi }) {
  switch (live) {
    case 'projects_completion':
      return <CompletionTile {...props} />
    case 'projects_on_site':
      return <OnSiteTile {...props} />
    case 'projects_issues':
      return <IssuesTile {...props} />
    default:
      return <ProgressTile {...props} />
  }
}

import type { LiveKpi } from '@/features/shell/home-kpis'
import { CompletionTile } from './completion-tile'
import type { TileProps } from './home-tile'
import { ProgressTile } from './progress-tile'

/** Home's live Projects numbers, picked inside the lazy chunk so Home's first load stays put. */
export function ProjectsTile({ live, ...props }: TileProps & { live: LiveKpi }) {
  return live === 'projects_completion' ? (
    <CompletionTile {...props} />
  ) : (
    <ProgressTile {...props} />
  )
}

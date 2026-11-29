import type { LandHome } from '@vento/shared'
import { stalledLine } from './land-home-words'
import { LandStatTile, type TileProps } from './land-stat-tile'

function titles(home: LandHome) {
  const { count, stalled, byEntity } = home.titlesInProgress
  return {
    count,
    byEntity,
    filter: 'in_progress' as const,
    detail: (
      <span className={stalled > 0 ? 'font-medium text-status-rose-fg' : undefined}>
        {stalledLine(stalled)}
      </span>
    ),
  }
}

/**
 * Titles in progress (spec "Role homes", tile 2): parcels with a stage under way, how many have
 * stalled, and under *All companies* a bar per company. Opens the list filtered to them.
 */
export function TitlesInProgressTile(props: TileProps) {
  return <LandStatTile {...props} figure={titles} />
}

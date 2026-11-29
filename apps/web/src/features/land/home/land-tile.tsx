import type { LiveKpi } from '@/features/shell/home-kpis'
import { EncumbrancesTile } from './encumbrances-tile'
import type { TileProps } from './land-stat-tile'
import { TitlesInProgressTile } from './titles-tile'

/** Home's live Land & title numbers, picked inside the lazy chunk so Home's first load stays put. */
export function LandTile({ live, ...props }: TileProps & { live: LiveKpi }) {
  return live === 'land_encumbrances' ? (
    <EncumbrancesTile {...props} />
  ) : (
    <TitlesInProgressTile {...props} />
  )
}

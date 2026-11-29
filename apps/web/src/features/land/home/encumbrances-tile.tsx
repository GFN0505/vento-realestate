import type { LandHome } from '@vento/shared'
import { blockingLine, LAND_HOME_COPY } from './land-home-words'
import { LandStatTile, type TileProps } from './land-stat-tile'

function blocking(home: LandHome) {
  const { blockedParcels, oldestBlockingSince, byEntity } = home.encumbrances
  return {
    count: blockedParcels,
    byEntity,
    filter: 'blocked' as const,
    detail: (
      <span className={blockedParcels > 0 ? 'font-medium text-status-rose-fg' : undefined}>
        {blockingLine(blockedParcels, oldestBlockingSince)}
      </span>
    ),
  }
}

/**
 * Encumbrances blocking sales (spec "Role homes", tile 1): parcels whose new sales are blocked,
 * since when the oldest, and under *All companies* a bar per company. Opens the list on *Blocking
 * sales*, so the count and the rows match (Encumbered also lists mortgages that don't block).
 * Sales later turns it into *Units blocked* with their value.
 */
export function EncumbrancesTile({ label, icon }: TileProps) {
  // Phones show "Blocking sales": "Encumbrances blocking sales" can't fit half a 375 px row
  // without breaking a word. The full label stays the tile's name for screen readers.
  const phoneLabel = (
    <>
      <span aria-hidden className="md:hidden">
        {LAND_HOME_COPY.encumbrancesShort}
      </span>
      <span className="max-md:sr-only">{label}</span>
    </>
  )
  return <LandStatTile label={phoneLabel} icon={icon} figure={blocking} />
}

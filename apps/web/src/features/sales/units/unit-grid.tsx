import type { UnitGrid, UnitGridFilter } from '@vento/shared'
import { UnitTileButton } from './unit-tile'
import { matchesStatus, UNITS_COPY, unitsCount } from './unit-words'

type Props = {
  grid: UnitGrid
  type: string | undefined
  status: UnitGridFilter | undefined
  selectedId: string | undefined
  onOpen: (id: string) => void
  onIntent?: () => void
}

type Block = { id: string; name: string; tiles: UnitGrid['items'] }

/** The page's tiles by block, in the project's block order; units without one come last. */
export function groupByBlock(grid: Pick<UnitGrid, 'items' | 'areas'>): Block[] {
  const blocks: Block[] = grid.areas.map((a) => ({ id: a.id, name: a.name, tiles: [] }))
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const loose: Block = { id: 'none', name: UNITS_COPY.noBlock, tiles: [] }
  for (const tile of grid.items) (byId.get(tile.areaId ?? '') ?? loose).tiles.push(tile)
  return [...blocks, loose].filter((b) => b.tiles.length > 0)
}

/**
 * Unit availability (board Sales): one tile per unit grouped by block, four a row on a phone.
 * Each block draws only once it's near the screen (`content-visibility`), so 300 tiles stay
 * light without virtualising.
 */
export function UnitGridView({ grid, type, status, selectedId, onOpen, onIntent }: Props) {
  const types = new Map(grid.types.map((t) => [t.id, t.name]))
  const blocked = grid.block !== null
  return (
    <div className="flex flex-col gap-3.5">
      {groupByBlock(grid).map((block) => {
        // On blocked land the available ones are Blocked, so the line says so.
        const open = block.tiles.filter((t) => t.status === 'available').length
        return (
          <section
            key={block.id}
            aria-label={block.name}
            className="flex flex-col gap-2.5 rounded-[10px] border bg-card px-3 py-3 [contain-intrinsic-size:auto_220px] [content-visibility:auto] sm:px-4 sm:py-3.5"
          >
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-heading font-semibold text-sm">{block.name}</h2>
              <span className="text-muted-foreground text-xs tabular-nums">
                {unitsCount(block.tiles.length)} · {open} {blocked ? 'blocked' : 'available'}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-[repeat(auto-fill,minmax(96px,1fr))]">
              {block.tiles.map((tile) => (
                <UnitTileButton
                  key={tile.id}
                  tile={tile}
                  typeName={types.get(tile.typeId) ?? ''}
                  blocked={blocked}
                  dimmed={
                    (type !== undefined && tile.typeId !== type) ||
                    !matchesStatus(status, tile, blocked)
                  }
                  selected={selectedId === tile.id}
                  onOpen={onOpen}
                  onIntent={onIntent}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

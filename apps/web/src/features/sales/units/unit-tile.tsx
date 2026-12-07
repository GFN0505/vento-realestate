import type { UnitTile as Tile } from '@vento/shared'
import { LockIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { statusWords, tilePrice, type UnitLook, unitLook } from './unit-words'

/** Unit status colours (DESIGN-NOTES): available is the brand outline, because picking it acts. */
export const LOOK_CLASS: Record<UnitLook, string> = {
  available: 'border-brand bg-card text-foreground',
  reserved: 'border-status-amber-border bg-status-amber-bg text-status-amber-fg',
  sold: 'border-status-blue-border bg-status-blue-bg text-status-blue-fg',
  not_released: 'border-status-slate-border bg-status-slate-bg text-status-slate-fg',
  blocked: 'border-status-slate-border bg-status-slate-bg text-status-slate-fg',
}

type Props = {
  tile: Tile
  typeName: string
  /** The project's land blocks new sales: an available tile reads Blocked. */
  blocked: boolean
  dimmed: boolean
  selected: boolean
  onOpen: (id: string) => void
  onIntent?: () => void
}

/**
 * One unit on the grid (board Sales): number, price or "No price", and its status in words.
 * Blocked is a slate tile with a rose line and a lock. Filters dim tiles, never hide them.
 */
export function UnitTileButton({
  tile,
  typeName,
  blocked,
  dimmed,
  selected,
  onOpen,
  onIntent,
}: Props) {
  const look = unitLook(tile.status, blocked)
  const status = statusWords(tile.status, blocked)
  const price = tilePrice(tile.listPrice)
  return (
    <button
      type="button"
      onClick={() => onOpen(tile.id)}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      // What's shown, in order, then the type: a voice user says what they see (WCAG 2.5.3).
      aria-label={`${tile.number}, ${price}, ${status}, ${typeName}`}
      aria-current={selected || undefined}
      title={`${tile.number} · ${typeName}`}
      className={cn(
        'relative flex min-h-14 min-w-0 flex-col gap-0.5 overflow-hidden rounded-lg border px-2 py-1.5 text-left outline-hidden transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        look === 'available' ? 'border-[1.5px]' : 'border',
        LOOK_CLASS[look],
        dimmed && 'opacity-40',
        selected && 'ring-2 ring-ring',
      )}
    >
      {look === 'blocked' && (
        <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-status-rose" />
      )}
      <span className="flex items-center justify-between gap-1 font-bold text-xs">
        {/* The trailing spaces don't show; they keep the words apart for the label check. */}
        <span className="truncate">{tile.number} </span>
        {look === 'blocked' && (
          <LockIcon aria-hidden className="size-3 shrink-0 text-status-rose-fg" />
        )}
      </span>
      <span
        className={cn(
          'truncate font-semibold text-[11px] tabular-nums',
          !tile.listPrice && 'font-medium text-muted-foreground',
        )}
      >
        {price}{' '}
      </span>
      <span className="truncate font-semibold text-[10px] opacity-90">{status} </span>
    </button>
  )
}

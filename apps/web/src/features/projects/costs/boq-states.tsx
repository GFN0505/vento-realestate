import { CloudOffIcon, PlusIcon, SearchXIcon, TableIcon } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { COSTS_COPY } from './costs-words'
import { preloadItemSheet } from './item-sheet-lazy'

export function AddItemButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadItemSheet}
      onFocus={preloadItemSheet}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {COSTS_COPY.addItem}
    </Button>
  )
}

/** No items at all: what a BoQ is for, and one way to start. */
export function BoqEmpty({ onAdd }: { onAdd: (() => void) | null }) {
  return (
    <EmptyState icon={TableIcon} action={onAdd && <AddItemButton onClick={onAdd} />}>
      {COSTS_COPY.boqEmpty}
    </EmptyState>
  )
}

/** The search or a phase matched nothing. */
export function BoqFilteredEmpty({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      icon={SearchXIcon}
      action={
        <Button variant="outline" onClick={onClear} className="max-md:h-11">
          Clear search
        </Button>
      }
    >
      {COSTS_COPY.boqFilteredEmpty}
    </EmptyState>
  )
}

export function CostsError({
  message,
  onRetry,
  retrying,
}: {
  message: string
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <span role="alert">{message}</span>
    </EmptyState>
  )
}

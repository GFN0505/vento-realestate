import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ArchiveIcon, PlusIcon, SearchXIcon, UsersIcon } from 'lucide-react'
import { preloadBuyerSheet } from './buyer-sheet-lazy'
import { BUYERS_COPY } from './buyers-words'

export function AddBuyerButton({
  onClick,
  className,
}: {
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadBuyerSheet}
      onFocus={preloadBuyerSheet}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {BUYERS_COPY.addBuyer}
    </Button>
  )
}

type EmptyProps = {
  filtered: boolean
  archived: boolean
  onClear: () => void
  onAdd: (() => void) | null
}

/** No rows: filters matched nothing, no archived buyers, or none added yet. */
export function BuyersEmpty({ filtered, archived, onClear, onAdd }: EmptyProps) {
  if (filtered || archived) {
    const onlyArchived = archived && !filtered
    return (
      <EmptyState
        icon={onlyArchived ? ArchiveIcon : SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {onlyArchived ? 'Show live buyers' : BUYERS_COPY.clearFilters}
          </Button>
        }
      >
        {onlyArchived ? BUYERS_COPY.archivedEmpty : BUYERS_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={UsersIcon} action={onAdd && <AddBuyerButton onClick={onAdd} />}>
      {BUYERS_COPY.empty}
    </EmptyState>
  )
}

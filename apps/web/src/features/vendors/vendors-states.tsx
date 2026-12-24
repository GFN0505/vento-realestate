import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ClipboardCheckIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { preloadVendorSheet } from './vendor-sheets-lazy'
import { VENDORS_COPY } from './vendor-words'

export function AddVendorButton({
  onClick,
  className,
}: {
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadVendorSheet}
      onFocus={preloadVendorSheet}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {VENDORS_COPY.addVendor}
    </Button>
  )
}

/** Loading, in the final layout: table rows on desktop, cards on phones. */
export function VendorsSkeleton({ phone }: { phone: boolean }) {
  const rows = [0, 1, 2, 3, 4, 5]
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {rows.map((i) => (
          <div
            key={i}
            className="flex h-24 flex-col justify-center gap-2 rounded-xl border bg-card px-3.5"
          >
            <Skeleton className="h-3.5 w-44" />
            <Skeleton className="h-3 w-56" />
            <Skeleton className="h-3 w-36" />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div aria-hidden className="overflow-hidden rounded-lg border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      {rows.map((i) => (
        <div key={i} className="flex h-[60px] items-center gap-6 border-b px-5 last:border-b-0">
          <Skeleton className="h-3.5 w-[20%]" />
          <Skeleton className="h-3 w-[12%]" />
          <Skeleton className="h-3.5 w-[16%]" />
          <Skeleton className="h-3.5 w-[22%] max-xl:hidden" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
      ))}
    </div>
  )
}

type EmptyProps = {
  filtered: boolean
  archived: boolean
  onClear: () => void
  onAdd: (() => void) | null
}

/** No rows: filters matched nothing, no archived vendors, or none added yet. */
export function VendorsEmpty({ filtered, archived, onClear, onAdd }: EmptyProps) {
  if (filtered || archived) {
    const onlyArchived = archived && !filtered
    return (
      <EmptyState
        icon={onlyArchived ? ClipboardCheckIcon : SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {onlyArchived ? 'Show all vendors' : VENDORS_COPY.clearFilters}
          </Button>
        }
      >
        {onlyArchived ? VENDORS_COPY.archivedEmpty : VENDORS_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={ClipboardCheckIcon} action={onAdd && <AddVendorButton onClick={onAdd} />}>
      {VENDORS_COPY.empty}
    </EmptyState>
  )
}

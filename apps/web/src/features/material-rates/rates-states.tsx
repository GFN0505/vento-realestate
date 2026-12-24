import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { PackageIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { preloadQuoteSheet } from './rates-sheets-lazy'
import { RATES_COPY } from './rates-words'

export function AddQuoteButton({
  onClick,
  className,
}: {
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadQuoteSheet}
      onFocus={preloadQuoteSheet}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {RATES_COPY.addQuote}
    </Button>
  )
}

/** Loading, in the final layout: table rows on desktop, cards on phones. */
export function RatesSkeleton({ phone }: { phone: boolean }) {
  const rows = [0, 1, 2, 3, 4, 5]
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {rows.map((i) => (
          <div
            key={i}
            className="flex h-16 flex-col justify-center gap-2 rounded-xl border bg-card px-3.5"
          >
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-52" />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div aria-hidden className="overflow-hidden rounded-lg border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      {rows.map((i) => (
        <div key={i} className="flex h-[52px] items-center gap-6 border-b px-5 last:border-b-0">
          <Skeleton className="h-3.5 w-[20%]" />
          <Skeleton className="h-3 w-[10%]" />
          <Skeleton className="ml-auto h-3.5 w-[10%]" />
          <Skeleton className="h-3.5 w-[10%]" />
          <Skeleton className="h-3.5 w-[24%]" />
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

/** No rows: filters matched nothing, no archived materials, or an empty library. */
export function RatesEmpty({ filtered, archived, onClear, onAdd }: EmptyProps) {
  if (filtered || archived) {
    return (
      <EmptyState
        icon={archived && !filtered ? PackageIcon : SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {archived && !filtered ? 'Show all materials' : RATES_COPY.clearFilters}
          </Button>
        }
      >
        {archived && !filtered ? RATES_COPY.archivedEmpty : RATES_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={PackageIcon} action={onAdd && <AddQuoteButton onClick={onAdd} />}>
      {RATES_COPY.empty}
    </EmptyState>
  )
}

import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon, SearchXIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { UNITS_COPY } from './unit-words'

const BLOCKS = [12, 8] as const

/** Blocks of tiles in the grid's final layout. */
export function GridSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3.5">
      {BLOCKS.map((n) => (
        <div
          key={n}
          className="flex flex-col gap-2.5 rounded-[10px] border bg-card px-3 py-3 sm:px-4"
        >
          <Skeleton className="h-4 w-24" />
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-[repeat(auto-fill,minmax(96px,1fr))]">
            {Array.from({ length: n }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
              <Skeleton key={i} className="h-14 rounded-lg" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Rows in the list's final layout. */
export function ListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3 rounded-[10px] border bg-card p-4">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex items-center justify-between gap-3">
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      ))}
    </div>
  )
}

export function UnitsError({
  onRetry,
  retrying,
  message = UNITS_COPY.loadError,
}: {
  onRetry: () => void
  retrying: boolean
  message?: string
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-[10px] border bg-card px-4 py-5">
      <p role="alert" className="text-[13px] text-muted-foreground">
        {message}
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={retrying}
        className="max-md:h-11"
      >
        Try again
      </Button>
    </div>
  )
}

/** No units yet (one action), or none match the chips and search (Clear filters). */
export function UnitsEmpty({
  filtered,
  onClear,
  action,
}: {
  filtered: boolean
  /** Only with filters. */
  onClear?: () => void
  action: ReactNode
}) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            Clear filters
          </Button>
        }
      >
        {UNITS_COPY.filtered}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={Building2Icon} action={action}>
      {UNITS_COPY.empty}
    </EmptyState>
  )
}

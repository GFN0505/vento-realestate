import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArchiveIcon, BookOpenIcon, SearchXIcon } from 'lucide-react'
import { CHART_COPY } from './chart-words'

/** Two class cards with rows in the final layout, so nothing moves when the chart arrives. */
export function ChartSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      {[6, 4].map((n) => (
        <div key={n} className="overflow-hidden rounded-[10px] border bg-card">
          <div className="border-b bg-muted/40 px-4 py-3 sm:px-5">
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="divide-y">
            {Array.from({ length: n }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
              <div key={i} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
                <Skeleton className="h-4 w-12" />
                <Skeleton className="h-4 flex-1 max-w-64" />
                <Skeleton className="h-4 w-20 max-sm:hidden" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** No rows: the search or class matched nothing, nothing is archived, or (never, in practice) none. */
export function ChartEmpty({
  filtered,
  archived,
  onClear,
}: {
  filtered: boolean
  archived: boolean
  onClear: () => void
}) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {CHART_COPY.clearFilters}
          </Button>
        }
      >
        <span className="block font-medium text-foreground">{CHART_COPY.filteredEmpty}</span>
        {CHART_COPY.filteredHint}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={archived ? ArchiveIcon : BookOpenIcon}>
      {archived ? CHART_COPY.archivedEmpty : CHART_COPY.empty}
    </EmptyState>
  )
}

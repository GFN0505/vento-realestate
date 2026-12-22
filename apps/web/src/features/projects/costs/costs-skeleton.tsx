import { Skeleton } from '@/components/ui/skeleton'

/**
 * Loading, in each tab's final layout: the BoQ's summary strip, chips and item rows; the
 * budget's four facts and phase bars. The same heights as the real thing, so nothing jumps.
 */
export function CostsSkeleton({ tab }: { tab: 'boq' | 'budget' }) {
  const rows = [0, 1, 2, 3, 4]
  if (tab === 'budget') {
    return (
      <div aria-hidden className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[88px] rounded-lg" />
          ))}
        </div>
        <div className="flex flex-col gap-5 rounded-lg border bg-card p-4 sm:p-5">
          {rows.map((i) => (
            <div key={i} className="flex flex-col gap-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-2.5 w-full" />
            </div>
          ))}
        </div>
      </div>
    )
  }
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-[76px] rounded-lg" />
      <div className="flex gap-2">
        <Skeleton className="h-8 w-16 rounded-full" />
        <Skeleton className="h-8 w-36 rounded-full" />
        <Skeleton className="h-8 w-36 rounded-full" />
      </div>
      <div className="overflow-hidden rounded-lg border bg-card">
        {rows.map((i) => (
          <div key={i} className="flex h-[60px] items-center gap-4 border-b px-4 last:border-b-0">
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-48" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="h-3.5 w-20" />
          </div>
        ))}
      </div>
    </div>
  )
}

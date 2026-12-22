import { Skeleton } from '@/components/ui/skeleton'

/** Loading, in the feed's shape: a day heading and three entries. */
export function FeedSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3">
      <Skeleton className="h-3.5 w-20" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2.5 rounded-[10px] border bg-card p-3.5 sm:p-4">
          <Skeleton className="h-3.5 w-56" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-3/4" />
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            <Skeleton className="aspect-4/3 rounded-lg" />
            <Skeleton className="aspect-4/3 rounded-lg" />
          </div>
          <Skeleton className="h-3 w-40" />
        </div>
      ))}
    </div>
  )
}

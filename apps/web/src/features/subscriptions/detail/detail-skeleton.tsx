import { Skeleton } from '@/components/ui/skeleton'

/** Loading, in the final layout: header, then the plan beside price and letters. */
export function DetailSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-3.5 w-80 max-w-full" />
        <Skeleton className="h-3.5 w-56" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-32 rounded-[10px]" />
          <Skeleton className="h-72 rounded-[10px]" />
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-56 rounded-[10px]" />
          <Skeleton className="h-36 rounded-[10px]" />
        </div>
      </div>
    </div>
  )
}

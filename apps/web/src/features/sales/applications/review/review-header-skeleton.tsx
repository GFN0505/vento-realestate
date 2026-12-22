import { Skeleton } from '@/components/ui/skeleton'

/** Loading, in the final layout: header, the decision beside the details. */
export function ReviewSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="h-3.5 w-80 max-w-full" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="flex flex-col gap-4 lg:order-2">
          <Skeleton className="h-28 rounded-[10px]" />
        </div>
        <div className="flex flex-col gap-4 lg:order-1">
          <Skeleton className="h-64 rounded-[10px]" />
          <Skeleton className="h-36 rounded-[10px]" />
          <Skeleton className="h-28 rounded-[10px]" />
        </div>
      </div>
    </div>
  )
}

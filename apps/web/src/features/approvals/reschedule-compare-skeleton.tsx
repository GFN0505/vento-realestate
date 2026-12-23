import { Skeleton } from '@/components/ui/skeleton'

/** The schedules' shape while they load: two columns of rows, one on phones. */
export function RescheduleCompareSkeleton() {
  return (
    <div aria-hidden className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @md:grid-cols-2">
        {[0, 1].map((col) => (
          <div
            key={col}
            className={col === 1 ? 'flex flex-col gap-2 max-md:hidden' : 'flex flex-col gap-2'}
          >
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-44 w-full rounded-[10px]" />
          </div>
        ))}
      </div>
    </div>
  )
}

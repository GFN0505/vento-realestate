import { Skeleton } from '@vento/ui/ui/skeleton'

/** The sheet while a draft loads, in the form's own layout: date and description, two lines, the foot. */
export function JournalSheetSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-10" />
          <Skeleton className="h-11 rounded-md" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-11 rounded-md" />
        </div>
      </div>
      {[0, 1].map((i) => (
        <div
          key={i}
          className="flex flex-col gap-3 rounded-[12px] border p-3.5 lg:flex-row lg:items-center lg:border-0 lg:p-0"
        >
          <Skeleton className="h-11 flex-1 rounded-md" />
          <Skeleton className="h-11 rounded-md lg:w-40" />
          <Skeleton className="h-11 rounded-md lg:w-40" />
        </div>
      ))}
      <Skeleton className="h-4 w-64 max-w-full" />
    </div>
  )
}

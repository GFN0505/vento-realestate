import { Skeleton } from '@vento/ui/ui/skeleton'

/** The rates bar, three balances and the footer, at their own height: nothing moves when they land. */
export function RevaluationSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col rounded-[12px] border bg-card">
        <div className="border-b px-4 py-3 sm:px-5">
          <Skeleton className="h-4 w-28" />
        </div>
        <div className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
          <Skeleton className="h-3 w-9" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-3 w-36" />
        </div>
      </div>
      <div className="flex flex-col divide-y rounded-[12px] border bg-card">
        <div className="px-4 py-3 sm:px-5">
          <Skeleton className="h-4 w-32" />
        </div>
        {['a', 'b', 'c'].map((k) => (
          <div key={k} className="flex items-start justify-between gap-4 px-4 py-3.5 sm:px-5">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-3.5 w-48 max-w-full" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-4 w-28" />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 rounded-[12px] border bg-card p-4 sm:p-5">
        <Skeleton className="h-4 w-64 max-w-full" />
        <Skeleton className="h-10 w-40 rounded-md max-sm:hidden" />
      </div>
    </div>
  )
}

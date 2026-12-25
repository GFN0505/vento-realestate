import { Skeleton } from '@vento/ui/ui/skeleton'

const ROWS = [0, 1, 2, 3, 4, 5, 6, 7]

/**
 * Journals while its first page loads, at the real rows' height (number over date, a line of
 * description, the amount), so nothing moves when they arrive.
 */
export function JournalsSkeleton({ phone }: { phone: boolean }) {
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {ROWS.map((i) => (
          <div
            key={i}
            className="flex h-[92px] flex-col justify-center gap-2.5 rounded-xl border bg-card px-3.5"
          >
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-3 w-56 max-w-full" />
            <Skeleton className="h-3 w-28" />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div aria-hidden className="@container overflow-hidden rounded-lg border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      {ROWS.map((i) => (
        <div
          key={i}
          className="flex h-[65px] items-start gap-6 border-b px-5 py-3.5 last:border-b-0"
        >
          <div className="flex w-20 shrink-0 flex-col gap-2">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-3 w-20" />
          </div>
          <Skeleton className="h-3.5 flex-1" />
          <Skeleton className="hidden h-3.5 w-[24%] @2xl:block" />
          <Skeleton className="h-3.5 w-28 shrink-0" />
        </div>
      ))}
    </div>
  )
}

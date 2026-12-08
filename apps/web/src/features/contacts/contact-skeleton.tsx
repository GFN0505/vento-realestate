import { Skeleton } from '@/components/ui/skeleton'

/** The profile's final layout in grey: header, then the main column beside the side cards. */
export function ContactSkeleton() {
  const card = (rows: number) => (
    <div className="flex flex-col gap-3 rounded-[10px] border bg-card p-5">
      <Skeleton className="h-4 w-28" />
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders never reorder.
        <Skeleton key={i} className="h-3.5 w-full" />
      ))}
    </div>
  )
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex items-start gap-3.5">
        <Skeleton className="size-11 shrink-0 rounded-full max-sm:hidden" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-7 w-64 max-w-full" />
          <Skeleton className="h-3.5 w-96 max-w-full" />
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="flex flex-col gap-4">
          {card(5)}
          {card(3)}
        </div>
        <div className="flex flex-col gap-4">
          {card(4)}
          {card(2)}
        </div>
      </div>
    </div>
  )
}

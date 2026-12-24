import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ClipboardXIcon, CloudOffIcon } from 'lucide-react'
import { VENDORS_COPY } from './vendor-words'

/** The list couldn't load: say so, and Try again in place. */
export function VendorsLoadError({
  onRetry,
  retrying,
}: {
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <span role="alert">{VENDORS_COPY.loadError}</span>
    </EmptyState>
  )
}

/** Not found (another organization's, or never a vendor), or a load that failed: Try again. */
export function VendorLoadError({
  error,
  retrying,
  onRetry,
}: {
  error: unknown
  retrying: boolean
  onRetry: () => void
}) {
  if (isNotFound(error)) {
    return (
      <EmptyState icon={ClipboardXIcon}>
        <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
          Vendor not found
        </h1>
        It may have been added in another organization, or the link is wrong.
      </EmptyState>
    )
  }
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
        Vendor couldn't load
      </h1>
      <span role="alert">{VENDORS_COPY.vendorLoadError}</span>
    </EmptyState>
  )
}

/** The profile's final layout in grey: header, then the two columns of cards. */
export function VendorSkeleton() {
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
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-3.5 w-96 max-w-full" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <div className="flex flex-col gap-4">
          {card(3)}
          {card(3)}
        </div>
        <div className="flex flex-col gap-4">
          {card(6)}
          {card(1)}
        </div>
      </div>
    </div>
  )
}

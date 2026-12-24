import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CloudOffIcon, ContactIcon, SearchXIcon, UserXIcon } from 'lucide-react'
import { CONTACTS_COPY } from './contact-words'

/** Loading, in the final layout: table rows on desktop, cards on phones. */
export function ContactsSkeleton({ phone }: { phone: boolean }) {
  const rows = [0, 1, 2, 3, 4, 5]
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {rows.map((i) => (
          <div
            key={i}
            className="flex h-[66px] flex-col justify-center gap-2 rounded-xl border bg-card px-3.5"
          >
            <Skeleton className="h-3.5 w-44" />
            <Skeleton className="h-3 w-56" />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div aria-hidden className="overflow-hidden rounded-lg border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      {rows.map((i) => (
        <div key={i} className="flex h-[60px] items-center gap-6 border-b px-5 last:border-b-0">
          <Skeleton className="h-3.5 w-[22%]" />
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-3.5 w-[14%]" />
          <Skeleton className="h-3.5 w-[20%] max-lg:hidden" />
          <Skeleton className="h-3.5 w-[12%]" />
        </div>
      ))}
    </div>
  )
}

/** No rows: the filters matched nothing, or nobody has been added yet. */
export function ContactsEmpty({
  filtered,
  onClear,
  canAddBuyer,
}: {
  filtered: boolean
  onClear: () => void
  canAddBuyer: boolean
}) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {CONTACTS_COPY.clearFilters}
          </Button>
        }
      >
        {CONTACTS_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return (
    <EmptyState
      icon={ContactIcon}
      action={
        canAddBuyer && (
          <Button asChild className="max-md:h-11">
            <Link to="/sales/buyers" search={{ sheet: 'add' }}>
              Add buyer
            </Link>
          </Button>
        )
      }
    >
      {CONTACTS_COPY.empty}
    </EmptyState>
  )
}

export function LoadError({
  message,
  onRetry,
  retrying,
}: {
  message: string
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
      <span role="alert">{message}</span>
    </EmptyState>
  )
}

/** Not found (another organization's, or no role this viewer may see), or a failed load. */
export function ContactLoadError(props: {
  error: unknown
  retrying: boolean
  onRetry: () => void
}) {
  if (isNotFound(props.error)) {
    return (
      <EmptyState icon={UserXIcon}>
        <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
          Contact not found
        </h1>
        It may be in another organization, or the link is wrong.
      </EmptyState>
    )
  }
  return <LoadError message={CONTACTS_COPY.contactLoadError} {...props} />
}

import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ClipboardListIcon, CloudOffIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { POS_LIST_COPY, PROCUREMENT_COPY } from './procurement-words'

/**
 * **New purchase order**: the form, for the top bar's project when one is picked (the shell keeps
 * `?project=` across pages); without one, the form asks which project.
 */
export function NewPoLink({ className }: { className?: string }) {
  return (
    <Button asChild className={cn('max-md:h-11', className)}>
      <Link
        to="/purchase-orders/$poId"
        params={{ poId: 'new' }}
        search={{ from: 'list' }}
        preload="intent"
      >
        <PlusIcon aria-hidden />
        {PROCUREMENT_COPY.newPo}
      </Link>
    </Button>
  )
}

/** Loading, in the final layout: table rows on desktop, cards on phones. */
export function PosListSkeleton({ phone }: { phone: boolean }) {
  const rows = [0, 1, 2, 3, 4, 5]
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {rows.map((i) => (
          <div
            key={i}
            className="flex h-[92px] flex-col justify-center gap-2 rounded-xl border bg-card px-3.5"
          >
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-3 w-56" />
            <Skeleton className="h-3 w-36" />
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
          <Skeleton className="h-3.5 w-[18%]" />
          <Skeleton className="h-3.5 w-[30%]" />
          <Skeleton className="h-3.5 w-[10%]" />
          <Skeleton className="h-3 w-[8%]" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      ))}
    </div>
  )
}

type EmptyProps = {
  /** A chip or search is on: say so and offer Clear filters. */
  filtered: boolean
  /** The top bar has one project picked. */
  project: boolean
  onClear: () => void
  canDraft: boolean
}

/** No rows: the filters matched nothing, or there are no purchase orders yet (here). */
export function PosListEmpty({ filtered, project, onClear, canDraft }: EmptyProps) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {POS_LIST_COPY.clearFilters}
          </Button>
        }
      >
        {POS_LIST_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  const words = project
    ? POS_LIST_COPY.emptyProject
    : canDraft
      ? POS_LIST_COPY.empty
      : POS_LIST_COPY.emptyReader
  return (
    // Phones have the sticky New purchase order under the list already.
    <EmptyState
      icon={ClipboardListIcon}
      action={canDraft && <NewPoLink className="max-md:hidden" />}
    >
      {words}
    </EmptyState>
  )
}

export function PosListError({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <EmptyState
      icon={CloudOffIcon}
      action={
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="max-md:h-11">
          Try again
        </Button>
      }
    >
      <span role="alert">{POS_LIST_COPY.loadError}</span>
    </EmptyState>
  )
}

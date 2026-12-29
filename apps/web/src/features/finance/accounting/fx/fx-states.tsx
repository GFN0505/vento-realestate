import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftRightIcon, PlusIcon, SearchXIcon } from 'lucide-react'
import { ADD_ATTR } from './fx-focus'
import { FX_COPY } from './fx-words'

/** No rates at all: what this is, and **Add rate** for whoever can. */
export function FxEmpty({ onAdd }: { onAdd: (() => void) | null }) {
  return (
    <EmptyState
      icon={ArrowLeftRightIcon}
      action={
        onAdd && (
          <Button onClick={onAdd} {...{ [ADD_ATTR]: '' }} className="max-md:h-11">
            <PlusIcon aria-hidden />
            {FX_COPY.addRate}
          </Button>
        )
      }
    >
      {FX_COPY.empty}
    </EmptyState>
  )
}

/** Every rate was withdrawn: they are kept, one switch away. */
export function FxOnlyWithdrawn({ onShow }: { onShow: () => void }) {
  return (
    <EmptyState
      icon={ArrowLeftRightIcon}
      action={
        <Button variant="outline" onClick={onShow} className="max-md:h-11">
          {FX_COPY.showWithdrawn}
        </Button>
      }
    >
      {FX_COPY.onlyWithdrawn}
    </EmptyState>
  )
}

export function FxFilteredEmpty({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      icon={SearchXIcon}
      action={
        <Button variant="outline" onClick={onClear} className="max-md:h-11">
          {FX_COPY.clearFilters}
        </Button>
      }
    >
      {FX_COPY.filteredEmpty}
    </EmptyState>
  )
}

/** Rows at their own height: cards on phones, the table's rows otherwise. */
export function FxSkeleton({ phone }: { phone: boolean }) {
  const keys = ['a', 'b', 'c', 'd', 'e']
  if (phone) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        {keys.slice(0, 3).map((k) => (
          <div key={k} className="flex flex-col gap-2 rounded-xl border bg-card px-3.5 py-3">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        ))}
      </div>
    )
  }
  return (
    <div aria-hidden className="overflow-hidden rounded-lg border bg-card">
      <div className="h-10 border-b bg-muted/40" />
      <div className="divide-y">
        {keys.map((k) => (
          <div key={k} className="flex items-center gap-6 px-5 py-4">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-10" />
            <Skeleton className="ml-auto h-3.5 w-24" />
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  )
}

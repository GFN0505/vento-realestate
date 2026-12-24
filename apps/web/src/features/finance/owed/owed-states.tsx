import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { CircleCheckBigIcon, SearchXIcon } from 'lucide-react'
import type { OwedSearch } from './owed-search'
import { OWED_COPY } from './owed-words'

/** No rows: the search matched nothing, or nobody owes (a good day, said plainly). */
export function OwedEmpty({
  show,
  filtered,
  onClear,
}: {
  show: OwedSearch['show']
  filtered: boolean
  onClear: () => void
}) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {OWED_COPY.clearFilters}
          </Button>
        }
      >
        <span className="block font-medium text-foreground">{OWED_COPY.filteredEmpty}</span>
        {OWED_COPY.filteredHint}
      </EmptyState>
    )
  }
  return (
    <EmptyState icon={CircleCheckBigIcon}>
      {show === 'due_soon' ? OWED_COPY.emptyDueSoon : OWED_COPY.empty}
    </EmptyState>
  )
}

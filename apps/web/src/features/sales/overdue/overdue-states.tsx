import { CircleCheckBigIcon, SearchXIcon } from 'lucide-react'
import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import { OVERDUE_COPY } from './overdue-words'

/** No rows: the filters matched nothing, or nobody is behind (a good day, said plainly). */
export function OverdueEmpty({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {OVERDUE_COPY.clearFilters}
          </Button>
        }
      >
        {OVERDUE_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return <EmptyState icon={CircleCheckBigIcon}>{OVERDUE_COPY.empty}</EmptyState>
}

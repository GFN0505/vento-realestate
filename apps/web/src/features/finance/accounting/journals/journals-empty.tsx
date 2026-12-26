import {
  JOURNALS_EMPTY,
  JOURNALS_FILTERED_EMPTY,
  JOURNALS_SEARCH_HINT,
  type JournalList,
} from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { BookOpenTextIcon, SearchXIcon } from 'lucide-react'
import { isFiltered, type JournalsSearch } from './journals-search'
import { JOURNALS_COPY } from './journals-words'

/* Journals' empty states: words that aren't a reference, no entries yet, none in these filters. */

export function SearchHint({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState icon={SearchXIcon} action={<ClearButton onClear={onClear} />}>
      <span role="status">{JOURNALS_SEARCH_HINT}</span>
    </EmptyState>
  )
}

export function ClearButton({ onClear }: { onClear: () => void }) {
  return (
    <Button variant="outline" onClick={onClear} className="max-md:h-11">
      {JOURNALS_COPY.clearFilters}
    </Button>
  )
}

/** No entries yet; none in these filters; or a search that isn't a reference. */
export function Empty({
  data,
  search,
  onClear,
}: {
  data: JournalList
  search: JournalsSearch
  onClear: () => void
}) {
  if (!isFiltered(search)) {
    return <EmptyState icon={BookOpenTextIcon}>{JOURNALS_EMPTY}</EmptyState>
  }
  return (
    <EmptyState icon={SearchXIcon} action={<ClearButton onClear={onClear} />}>
      <span role="status">
        {data.notAReference ? JOURNALS_SEARCH_HINT : `${JOURNALS_FILTERED_EMPTY}.`}
      </span>
    </EmptyState>
  )
}

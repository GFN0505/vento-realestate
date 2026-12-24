import type { OwedList } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { SearchField } from '@vento/ui/components/search-field'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import type { OwedSearch } from './owed-search'
import { OWED_COPY, owedChips } from './owed-words'

type Props = {
  search: OwedSearch
  counts: OwedList['counts'] | undefined
  update: (patch: Partial<OwedSearch>) => void
}

/**
 * Search, the sort and the chips with their counts (`?show=`). The project is the top bar's. On a
 * computer the sort sits beside the search; on a phone beside the chips, which scroll under it,
 * so the toolbar is two rows, not three. One select, placed by the grid.
 */
export function OwedToolbar({ search, counts, update }: Props) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-2 sm:grid-cols-[18rem_12rem_minmax(0,1fr)] sm:gap-x-3">
      <SearchField
        id="owed-search"
        value={search.q}
        onSearch={(q) => update({ q })}
        label={OWED_COPY.search}
        placeholder={OWED_COPY.search}
        className="col-span-2 sm:col-span-1"
      />
      <div className="col-start-2 row-start-2 min-w-0 sm:row-start-1">
        <NativeSelect
          aria-label="Sort"
          value={search.sort ?? 'oldest'}
          onChange={(e) => update({ sort: e.target.value === 'amount' ? 'amount' : undefined })}
          className="max-sm:h-11"
        >
          <option value="oldest">Oldest first</option>
          <option value="amount">Largest first</option>
        </NativeSelect>
      </div>
      <FilterChips
        label="Show"
        chips={owedChips(counts)}
        value={search.show ?? 'all'}
        onChange={(chip) => update({ show: chip === 'all' ? undefined : chip })}
        // Beside the phone's sort, the row stops at the sort instead of the screen's edge.
        className={`${CHIP_ROW} col-start-1 row-start-2 max-sm:mr-0 max-sm:pr-1 sm:col-span-3`}
      />
    </div>
  )
}

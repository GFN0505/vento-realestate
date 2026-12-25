import { ACCOUNT_CLASS_LABELS, ACCOUNT_CLASSES, type ChartList } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { SearchField } from '@vento/ui/components/search-field'
import type { ChartSearch } from './chart-search'
import { CHART_COPY, chartChips } from './chart-words'

type Props = {
  search: ChartSearch
  counts: ChartList['counts'] | undefined
  update: (patch: Partial<ChartSearch>) => void
}

/**
 * Search (code or name), the class and the chips with their counts, all in the address. One row
 * from xl; below it the chips get a full-width row of their own, so all three always show: under
 * search and class on a tablet or laptop, between search and class on a phone.
 */
export function ChartToolbar({ search, counts, update }: Props) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[18rem_12rem] sm:gap-x-3 xl:grid-cols-[18rem_12rem_minmax(0,1fr)]">
      <SearchField
        id="chart-search"
        value={search.q}
        onSearch={(q) => update({ q })}
        label={CHART_COPY.search}
        placeholder={CHART_COPY.search}
      />
      <div className="order-3 min-w-0 sm:order-none sm:col-start-2 sm:row-start-1">
        <NativeSelect
          aria-label={CHART_COPY.classLabel}
          value={search.class ?? ''}
          onChange={(e) => {
            const value = ACCOUNT_CLASSES.find((c) => c === e.target.value)
            update({ class: value })
          }}
          className="max-sm:h-11"
        >
          <option value="">{CHART_COPY.allClasses}</option>
          {ACCOUNT_CLASSES.map((c) => (
            <option key={c} value={c}>
              {ACCOUNT_CLASS_LABELS[c]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <FilterChips
        label="Show"
        chips={chartChips(counts)}
        value={search.show ?? 'active'}
        onChange={(chip) => update({ show: chip === 'active' ? undefined : chip })}
        className="order-2 flex-wrap sm:order-none sm:col-span-2 sm:row-start-2 xl:col-span-1 xl:col-start-3 xl:row-start-1"
      />
    </div>
  )
}

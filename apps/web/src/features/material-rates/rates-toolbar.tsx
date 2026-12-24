import { FilterChips } from '@vento/ui/components/filter-chips'
import { SearchField } from '@vento/ui/components/search-field'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import type { RatesSearch } from './rates-search'
import { RATES_CHIPS, RATES_COPY, type RatesChip } from './rates-words'

type Props = {
  search: RatesSearch
  update: (patch: Partial<RatesSearch>) => void
}

/** Search and the All · groups · Archived chips, in the address. Phones: chips scroll sideways. */
export function RatesToolbar({ search, update }: Props) {
  const chip: RatesChip = search.archived ? 'archived' : (search.group ?? 'all')
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
      <SearchField
        id="rates-search"
        value={search.q}
        onSearch={(q) => update({ q, page: undefined })}
        label={RATES_COPY.search}
        placeholder={RATES_COPY.search}
        className="shrink-0 md:w-72"
      />
      <FilterChips
        label="Show"
        chips={RATES_CHIPS}
        value={chip}
        onChange={(value) =>
          update({
            group: value === 'all' || value === 'archived' ? undefined : value,
            archived: value === 'archived' ? true : undefined,
            page: undefined,
          })
        }
        className={CHIP_ROW}
      />
    </div>
  )
}

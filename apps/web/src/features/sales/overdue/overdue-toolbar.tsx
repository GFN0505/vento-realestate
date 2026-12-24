import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { SearchField } from '@vento/ui/components/search-field'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { SEGMENT_OPTIONS } from '../buyers/buyers-words'
import type { OverdueSearch } from './overdue-search'
import { BUCKET_CHIPS, OVERDUE_COPY } from './overdue-words'

type Props = { search: OverdueSearch; update: (patch: Partial<OverdueSearch>) => void }

/**
 * Search, where buyers live and the sort, then how late as chips (`?bucket=`). The project is
 * the top bar's.
 */
export function OverdueToolbar({ search, update }: Props) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <SearchField
          id="overdue-search"
          value={search.q}
          onSearch={(q) => update({ q })}
          label={OVERDUE_COPY.search}
          placeholder={OVERDUE_COPY.search}
          className="shrink-0 sm:w-72"
        />
        {/* Stacked on phones so "Largest amount first" is never cut off. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 sm:w-44 sm:flex-none">
            <NativeSelect
              aria-label="Where buyers live"
              value={search.segment ?? ''}
              onChange={(e) =>
                update({ segment: (e.target.value || undefined) as OverdueSearch['segment'] })
              }
            >
              <option value="">Living anywhere</option>
              {SEGMENT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="min-w-0 sm:w-48 sm:flex-none">
            <NativeSelect
              aria-label="Sort"
              value={search.sort ?? 'oldest'}
              onChange={(e) => update({ sort: e.target.value === 'amount' ? 'amount' : undefined })}
            >
              <option value="oldest">Oldest first</option>
              <option value="amount">Largest amount first</option>
            </NativeSelect>
          </div>
        </div>
      </div>
      <FilterChips
        label="How late"
        chips={BUCKET_CHIPS}
        value={search.bucket ?? 'all'}
        onChange={(chip) => update({ bucket: chip === 'all' ? undefined : chip })}
        className={CHIP_ROW}
      />
    </div>
  )
}

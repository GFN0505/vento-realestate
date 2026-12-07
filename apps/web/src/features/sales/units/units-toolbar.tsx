import type { UnitGrid } from '@vento/shared'
import { FilterChips } from '@/components/filter-chips'
import { SearchField } from '@/components/search-field'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { cn } from '@/lib/utils'
import { LIST_STATUS_CHIPS, STATUS_CHIPS, UNITS_COPY } from './unit-words'
import type { UnitsSearch } from './units-search'
import type { UnitsAddress } from './use-units-address'

/** Grid or List, held in the address (`?view=list`). */
export function ViewToggle({ list, onView }: { list: boolean; onView: (list: boolean) => void }) {
  return (
    <fieldset aria-label="View" className="flex rounded-lg border bg-muted p-[3px]">
      {(
        [
          [false, 'Grid'],
          [true, 'List'],
        ] as const
      ).map(([value, label]) => (
        <button
          key={label}
          type="button"
          aria-pressed={list === value}
          onClick={() => onView(value)}
          className={cn(
            'h-10 rounded-md px-3.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8',
            list === value
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </fieldset>
  )
}

type Props = {
  search: UnitsSearch
  address: UnitsAddress
  /** The project's types (grid); the list filters by type only within one project. */
  types: UnitGrid['types'] | null
  onTypes?: () => void
}

/** Search (list), the Type chips (one project) and the Status chips. */
export function UnitsToolbar({ search, address, types, onTypes }: Props) {
  const list = search.view === 'list'
  return (
    <div className="flex flex-col gap-2">
      {list && (
        <SearchField
          id="units-search"
          value={search.q}
          onSearch={(q) => address.filter({ q })}
          label={UNITS_COPY.search}
          placeholder={UNITS_COPY.search}
          className="md:w-72"
        />
      )}
      {types && types.length > 1 && (
        <div className="flex items-center gap-2">
          <FilterChips
            label="Type"
            chips={[
              { value: 'all', label: 'All types' },
              ...types.map((t) => ({ value: t.id, label: t.name })),
            ]}
            value={search.type ?? 'all'}
            onChange={(v) => address.filter({ type: v === 'all' ? undefined : v })}
            className={CHIP_ROW}
          />
        </div>
      )}
      <div className="flex items-center gap-3">
        <FilterChips
          label="Status"
          chips={list ? LIST_STATUS_CHIPS : STATUS_CHIPS}
          value={search.status ?? 'all'}
          onChange={(v) => address.filter({ status: v === 'all' ? undefined : v })}
          className={cn(CHIP_ROW, 'min-w-0 flex-1')}
        />
        {onTypes && (
          <button
            type="button"
            onClick={onTypes}
            className="shrink-0 rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3"
          >
            Unit types
          </button>
        )}
      </div>
    </div>
  )
}

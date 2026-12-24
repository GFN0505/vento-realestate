import type { UnitGrid } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { SearchField } from '@vento/ui/components/search-field'
import { cn } from '@vento/ui/lib/utils'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { LIST_STATUS_CHIPS, STATUS_CHIPS, UNITS_COPY } from './unit-words'
import type { UnitsSearch } from './units-search'
import type { UnitsAddress } from './use-units-address'

/** Grid or List, held in the address (`?view=list`). */
export function ViewToggle({ list, onView }: { list: boolean; onView: (list: boolean) => void }) {
  return (
    <fieldset aria-label="View" className="flex rounded-lg border bg-card p-[3px]">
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
            'h-11 rounded-md px-3.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8',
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
}

/** Search (list), the Type chips (one project) and the Status chips. */
export function UnitsToolbar({ search, address, types }: Props) {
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
      {/* One row that scrolls sideways on phones (the tiles come up sooner); two rows from md. */}
      <div className={cn(CHIP_ROW, 'flex gap-4 md:flex-col md:gap-2')}>
        {types && types.length > 1 && (
          <FilterChips
            label="Type"
            chips={[
              { value: 'all', label: 'All types' },
              ...types.map((t) => ({ value: t.id, label: t.name })),
            ]}
            value={search.type ?? 'all'}
            onChange={(v) => address.filter({ type: v === 'all' ? undefined : v })}
            className="shrink-0"
          />
        )}
        <FilterChips
          label="Status"
          chips={list ? LIST_STATUS_CHIPS : STATUS_CHIPS}
          value={search.status ?? 'all'}
          onChange={(v) => address.filter({ status: v === 'all' ? undefined : v })}
          className="shrink-0"
        />
      </div>
    </div>
  )
}

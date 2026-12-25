import { EARLIEST_DATE, EARLIEST_DATE_MESSAGE, lagosTodayIso } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { Input } from '@vento/ui/ui/input'
import { Switch } from '@vento/ui/ui/switch'
import { useId, useState } from 'react'
import type { TbSearch } from './tb-search'
import { TB_COPY } from './tb-words'
import type { useTbAddress } from './use-tb-address'

type Props = { search: TbSearch; address: ReturnType<typeof useTbAddress> }

/**
 * As at (today by default), Year to date or This month, and "Show accounts with no balance".
 * A day before 1900 is said in place and never asked for.
 */
export function TbControls({ search, address }: Props) {
  const id = useId()
  const asAt = search.asAt ?? lagosTodayIso()
  const [typed, setTyped] = useState<string>()
  const value = typed ?? asAt
  const early = typed !== undefined && typed !== '' && typed < EARLIEST_DATE
  const commit = (v: string) => {
    setTyped(v)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v < EARLIEST_DATE) return
    setTyped(undefined)
    address.set({ asAt: v === lagosTodayIso() ? undefined : v })
  }
  return (
    <div className="flex flex-col gap-x-4 gap-y-5 sm:flex-row sm:flex-wrap sm:items-end">
      <div className="relative flex flex-col gap-1.5">
        <label htmlFor={`${id}-as-at`} className="font-medium text-[13px]">
          {TB_COPY.asAt}
        </label>
        <Input
          id={`${id}-as-at`}
          name="asAt"
          type="date"
          min={EARLIEST_DATE}
          value={value}
          onChange={(e) => commit(e.target.value)}
          aria-invalid={early || undefined}
          aria-describedby={early ? `${id}-as-at-error` : undefined}
          className="h-11 w-full tabular-nums sm:w-44 md:h-10"
        />
        {/* Under the field without taking room in the row, so nothing beside or below moves. */}
        <p
          id={`${id}-as-at-error`}
          role="alert"
          className="pointer-events-none absolute top-full left-0 mt-1 whitespace-nowrap text-destructive text-xs"
        >
          {early ? EARLIEST_DATE_MESSAGE : null}
        </p>
      </div>
      <FilterChips
        label={TB_COPY.period}
        chips={[
          { value: 'year', label: TB_COPY.yearToDate },
          { value: 'month', label: TB_COPY.thisMonth },
        ]}
        value={search.period ?? 'year'}
        onChange={(v) => address.set({ period: v === 'month' ? 'month' : undefined })}
        className="sm:h-10"
      />
      <label
        htmlFor={`${id}-show-all`}
        className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[13px] md:min-h-10"
      >
        <Switch
          id={`${id}-show-all`}
          checked={search.show === 'all'}
          onCheckedChange={(on) => address.set({ show: on ? 'all' : undefined })}
        />
        {TB_COPY.showAll}
      </label>
    </div>
  )
}

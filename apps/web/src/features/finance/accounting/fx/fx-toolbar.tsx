import { useQuery } from '@tanstack/react-query'
import { type FxCurrency, lagosTodayIso, ledgerPresets } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { Button } from '@vento/ui/ui/button'
import { Switch } from '@vento/ui/ui/switch'
import { XIcon } from 'lucide-react'
import { useMemo } from 'react'
import { organizationQuery } from '@/features/organization/profile/organization-queries'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { PeriodPicker } from '../period-picker'
import { type FxSearch, isFiltered } from './fx-search'
import { FX_COPY, FX_ORDER } from './fx-words'
import type { useFxAddress } from './use-fx-address'

type Chip = 'all' | FxCurrency

const CHIPS: readonly { value: Chip; label: string }[] = [
  { value: 'all', label: 'All' },
  ...FX_ORDER.map((c) => ({ value: c, label: c })),
]

type Props = { search: FxSearch; address: ReturnType<typeof useFxAddress> }

/**
 * The currency chips, the rate dates and **Show withdrawn**, all in the address; **Clear
 * filters** once anything narrows the list (Correct it narrows it to one rate).
 */
export function FxToolbar({ search, address }: Props) {
  const fyStart = useQuery(organizationQuery()).data?.financialYearStartMonth ?? 1
  const presets = useMemo(() => ledgerPresets(lagosTodayIso(), null, fyStart), [fyStart])
  return (
    <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-3">
      <FilterChips<Chip>
        label={FX_COPY.currencyLabel}
        chips={CHIPS}
        value={search.currency ?? 'all'}
        onChange={(c) => address.filter({ currency: c === 'all' ? undefined : c })}
        className={CHIP_ROW}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:ml-auto">
        <PeriodPicker
          value={{ from: search.from, to: search.to }}
          onChange={(p) => address.filter({ from: p.from, to: p.to })}
          presets={presets}
          allowAll
          className="min-w-40 flex-1 sm:w-56 sm:flex-none"
        />
        <label
          htmlFor="fx-withdrawn"
          className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 font-semibold text-[13px] text-muted-foreground md:min-h-10"
        >
          <Switch
            id="fx-withdrawn"
            checked={search.withdrawn === true}
            onCheckedChange={(on) => address.filter({ withdrawn: on ? true : undefined })}
          />
          {FX_COPY.showWithdrawn}
        </label>
        {isFiltered(search) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={address.clear}
            className="shrink-0 max-md:h-11"
          >
            <XIcon aria-hidden />
            {FX_COPY.clearFilters}
          </Button>
        )}
      </div>
    </div>
  )
}

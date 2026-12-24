import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { SearchField } from '@vento/ui/components/search-field'
import { Switch } from '@vento/ui/ui/switch'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import type { BuyersSearch } from './buyers-search'
import { BUYERS_COPY, KYC_CHIPS, type KycChip, SEGMENT_OPTIONS } from './buyers-words'

type Props = {
  search: BuyersSearch
  showKyc: boolean
  update: (patch: Partial<BuyersSearch>) => void
}

/** Search, the KYC chips (Compliance view only), where buyers live, and Show archived. */
export function BuyersToolbar({ search, showKyc, update }: Props) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <SearchField
          id="buyers-search"
          value={search.q}
          onSearch={(q) => update({ q, page: undefined })}
          label={BUYERS_COPY.search}
          placeholder={BUYERS_COPY.search}
          className="shrink-0 sm:w-72"
        />
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 sm:w-48 sm:flex-none">
            <NativeSelect
              aria-label="Where buyers live"
              value={search.segment ?? ''}
              onChange={(e) =>
                update({
                  segment: (e.target.value || undefined) as BuyersSearch['segment'],
                  page: undefined,
                })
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
          <label
            htmlFor="buyers-archived"
            className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 font-semibold text-[13px] text-muted-foreground md:min-h-10"
          >
            <Switch
              id="buyers-archived"
              checked={search.archived === true}
              onCheckedChange={(on) => update({ archived: on || undefined, page: undefined })}
            />
            Show archived
          </label>
        </div>
      </div>
      {showKyc && (
        <FilterChips<KycChip>
          label="KYC"
          chips={KYC_CHIPS}
          value={search.kyc ?? 'all'}
          onChange={(chip) => update({ kyc: chip === 'all' ? undefined : chip, page: undefined })}
          className={CHIP_ROW}
        />
      )}
    </div>
  )
}

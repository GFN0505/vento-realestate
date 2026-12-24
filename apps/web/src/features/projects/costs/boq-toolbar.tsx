import { type BoqSummary, PHASE_LABELS } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { SearchField } from '@vento/ui/components/search-field'
import { CHIP_ROW } from './chip-row'
import { COSTS_COPY } from './costs-words'
import { compactNaira } from './money-words'

type Props = {
  summary: BoqSummary
  phaseId: string | undefined
  q: string | undefined
  onFilter: (patch: { phase?: string; q?: string }) => void
}

/** "Superstructure · ₦930m": each phase's chip carries its total. */
export function phaseChips(summary: BoqSummary) {
  return [
    { value: 'all', label: 'All' },
    ...summary.phases.map((p) => ({
      value: p.phaseId,
      label:
        p.itemCount > 0
          ? `${PHASE_LABELS[p.phase]} · ${compactNaira(p.budget)}`
          : PHASE_LABELS[p.phase],
    })),
  ]
}

/**
 * The BoQ's search ("Search items") and phase chips (All, then each phase with its total), both
 * in the address. Phones: the chips scroll sideways in one row under the search.
 */
export function BoqToolbar({ summary, phaseId, q, onFilter }: Props) {
  const chips = phaseChips(summary)
  const current = chips.some((c) => c.value === phaseId) ? (phaseId ?? 'all') : 'all'
  return (
    <div className="flex flex-col gap-2">
      <SearchField
        id="boq-search"
        value={q}
        onSearch={(text) => onFilter({ phase: phaseId, q: text })}
        label={COSTS_COPY.searchItems}
        placeholder={COSTS_COPY.searchItems}
        className="md:w-72"
      />
      <FilterChips
        label="Phase"
        chips={chips}
        value={current}
        onChange={(value) => onFilter({ phase: value === 'all' ? undefined : value, q })}
        className={CHIP_ROW}
      />
    </div>
  )
}

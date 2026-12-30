import { NativeSelect } from '@vento/ui/components/native-select'
import type { UnmatchedSearch } from './unmatched-search'
import { UNMATCHED_COPY, UNMATCHED_REASON_OPTIONS } from './unmatched-words'

/** One Reason select (ten reasons are too many chips for a phone); the phone's own picker opens. */
export function ReasonFilter({
  value,
  onChange,
}: {
  value: UnmatchedSearch['reason']
  onChange: (reason: UnmatchedSearch['reason']) => void
}) {
  return (
    <div className="flex items-center gap-2.5">
      <label htmlFor="unmatched-reason" className="font-semibold text-[13px]">
        {UNMATCHED_COPY.reasonsLabel}
      </label>
      <div className="w-full sm:w-64">
        <NativeSelect
          id="unmatched-reason"
          name="reason"
          value={value ?? 'all'}
          onChange={(event) => {
            const chip = UNMATCHED_REASON_OPTIONS.find((c) => c.value === event.target.value)
            onChange(chip && chip.value !== 'all' ? chip.value : undefined)
          }}
          className="md:h-9"
        >
          {UNMATCHED_REASON_OPTIONS.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </NativeSelect>
      </div>
    </div>
  )
}

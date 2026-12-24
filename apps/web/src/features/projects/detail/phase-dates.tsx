import { PHASE_LABELS } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { Input } from '@vento/ui/ui/input'
import { useId } from 'react'
import type { PhaseRow } from './phases-values'

type Props = {
  row: PhaseRow
  editable: boolean
  problem: string | null
  onChange: (patch: Partial<Pick<PhaseRow, 'start' | 'end'>>) => void
}

/**
 * A phase's planned Start and End. While planning they're date fields (the same as Land's);
 * after that they're the baseline, shown as text, so the keyboard doesn't stop on them.
 */
export function PhaseDates({ row, editable, problem, onChange }: Props) {
  const id = useId()
  const label = PHASE_LABELS[row.phase]
  if (!editable) {
    return (
      <dl className="grid grid-cols-2 gap-2 pl-7 text-[13px]">
        {(['start', 'end'] as const).map((key) => (
          <div key={key} className="flex flex-col gap-0.5">
            <dt className="font-medium text-muted-foreground text-xs">
              {key === 'start' ? 'Start' : 'End'}
            </dt>
            <dd className="tabular-nums">{row[key] ? formatDate(row[key]) : 'Not set'}</dd>
          </div>
        ))}
      </dl>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-2 pl-7">
      {(['start', 'end'] as const).map((key) => (
        <div key={key} className="flex flex-col gap-1">
          <label htmlFor={`${id}-${key}`} className="font-medium text-xs">
            {key === 'start' ? 'Start' : 'End'}
          </label>
          <Input
            id={`${id}-${key}`}
            type="date"
            aria-label={`${label} planned ${key}`}
            value={row[key]}
            aria-invalid={!!problem}
            aria-describedby={problem ? `${id}-problem` : undefined}
            className="tabular-nums"
            onChange={(e) => onChange({ [key]: e.target.value })}
          />
        </div>
      ))}
      {problem && (
        <p id={`${id}-problem`} role="alert" className="col-span-2 text-destructive text-xs">
          {problem}
        </p>
      )}
    </div>
  )
}

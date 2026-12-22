import { REJECT_REASON_LABELS, REJECT_REASONS, type RejectReason } from '@vento/shared'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ChoiceChips, FieldError } from '../site-diary/form/choice-chips'
import { parseMilli } from './goods-quantity'
import type { LineValues } from './goods-values'

const REASONS = REJECT_REASONS.map((r) => ({ value: r, label: REJECT_REASON_LABELS[r] }))
const field = 'flex min-w-0 flex-col gap-1.5'
const label = 'font-semibold text-[13px]'

type Props = {
  id: string
  unit: string
  value: LineValues
  problems: Record<string, string | undefined>
  onChange: (patch: Partial<LineValues>) => void
  onBlur: (field: string) => void
}

/** Rejected on a goods line, why (chips), and what was wrong for Other. */
export function GoodsRejection({ id, unit, value, problems, onChange, onBlur }: Props) {
  const rejected = parseMilli(value.rejected) ?? 0
  const errorId = (name: string) => (problems[name] ? `${id}-${name}-error` : undefined)
  return (
    <>
      <div className={field}>
        <label htmlFor={`${id}-rejected`} className={label}>
          Rejected <span className="font-normal text-muted-foreground">({unit})</span>
        </label>
        <Input
          id={`${id}-rejected`}
          name={`${id}-rejected`}
          inputMode="decimal"
          autoComplete="off"
          value={value.rejected}
          onChange={(e) => onChange({ rejected: e.target.value })}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => onBlur('rejected')}
          aria-invalid={problems.rejected ? true : undefined}
          aria-describedby={errorId('rejected')}
          className="h-11 w-32 tabular-nums"
        />
        <FieldError id={`${id}-rejected-error`} message={problems.rejected} />
      </div>

      {rejected > 0 && (
        <>
          <ChoiceChips<RejectReason | ''>
            legend="Why rejected?"
            choices={REASONS}
            value={value.rejectReason}
            onChange={(rejectReason) => onChange({ rejectReason })}
            invalid={Boolean(problems.rejectReason)}
            describedBy={errorId('rejectReason')}
          />
          <FieldError id={`${id}-rejectReason-error`} message={problems.rejectReason} />
        </>
      )}
      {rejected > 0 && value.rejectReason === 'other' && (
        <div className={field}>
          <label htmlFor={`${id}-rejectNote`} className={label}>
            What was wrong?
          </label>
          <Textarea
            id={`${id}-rejectNote`}
            name={`${id}-rejectNote`}
            rows={2}
            autoCapitalize="sentences"
            value={value.rejectNote}
            onChange={(e) => onChange({ rejectNote: e.target.value })}
            onBlur={() => onBlur('rejectNote')}
            aria-invalid={problems.rejectNote ? true : undefined}
            aria-describedby={errorId('rejectNote')}
          />
          <FieldError id={`${id}-rejectNote-error`} message={problems.rejectNote} />
        </div>
      )}
    </>
  )
}

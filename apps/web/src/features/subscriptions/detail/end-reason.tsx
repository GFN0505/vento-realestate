import { END_REASON_LABELS, END_REASONS_BY_KIND, type EndKind, type EndReason } from '@vento/shared'
import { Field, FieldError, FieldTitle } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { cn } from '@/lib/utils'

const choice =
  'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border px-3.5 font-medium text-[13px] transition-colors'
const chosen = 'border-selected-border bg-selected text-selected-foreground'
const notChosen = 'bg-card hover:bg-muted'

/**
 * The reason (board CancelSubscription's choice at the top): the kind's reasons as large choices,
 * the first one already picked. `${id}-reason` is the group, for focus after a refusal.
 */
export function EndReasonField({
  id,
  kind,
  value,
  problem,
  onChange,
}: {
  id: string
  kind: EndKind
  value: EndReason
  problem: string | undefined
  onChange: (reason: EndReason) => void
}) {
  return (
    <Field data-invalid={!!problem}>
      <FieldTitle id={`${id}-reason-title`}>Reason</FieldTitle>
      <RadioGroup
        id={`${id}-reason`}
        aria-labelledby={`${id}-reason-title`}
        aria-invalid={!!problem}
        aria-describedby={problem ? `${id}-reason-error` : undefined}
        value={value}
        onValueChange={(v) => onChange(v as EndReason)}
        className="grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]"
      >
        {END_REASONS_BY_KIND[kind].map((r) => (
          <label
            key={r}
            htmlFor={`${id}-reason-${r}`}
            className={cn(choice, value === r ? chosen : notChosen)}
          >
            <RadioGroupItem id={`${id}-reason-${r}`} value={r} />
            {END_REASON_LABELS[r]}
          </label>
        ))}
      </RadioGroup>
      <FieldError id={`${id}-reason-error`}>{problem}</FieldError>
    </Field>
  )
}

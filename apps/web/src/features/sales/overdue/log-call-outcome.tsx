import { CALL_OUTCOME_LABELS, CALL_OUTCOMES } from '@vento/shared'
import { formatDayMonth } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Field, FieldDescription, FieldError, FieldTitle } from '@vento/ui/ui/field'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import type { CallDraft } from './log-call-values'

// The choices keep their own colour when nothing is picked: the group's border and the words
// under it say what's missing.
const choice =
  'flex min-h-14 cursor-pointer items-center gap-3 rounded-[10px] border px-3.5 font-medium text-[14px] text-foreground transition-colors'
/** "Tunde" from "Tunde Bakare". */
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

const chosen = 'border-selected-border bg-selected text-selected-foreground'
const notChosen = 'bg-card hover:bg-muted'

/** "This replaces Tunde’s promise to pay on 15 Dec.": any new call ends the open promise. */
export function replacesText(buyerName: string, promiseOn: string): string {
  return `This replaces ${firstName(buyerName)}’s promise to pay on ${formatDayMonth(promiseOn)}.`
}

/** What happened, as four large choices (`${id}-reached` is the first, for focus). */
export function OutcomeField({
  id,
  value,
  problem,
  replaces,
  onChange,
}: {
  id: string
  value: CallDraft['outcome']
  problem: string | undefined
  replaces: string | null
  onChange: (outcome: CallDraft['outcome']) => void
}) {
  return (
    <Field data-invalid={!!problem}>
      <FieldTitle id={`${id}-outcome`}>What happened?</FieldTitle>
      <RadioGroup
        aria-labelledby={`${id}-outcome`}
        aria-invalid={!!problem}
        aria-describedby={problem ? `${id}-outcome-error` : undefined}
        value={value}
        onValueChange={(v) => onChange(v as CallDraft['outcome'])}
        className="grid-cols-2 gap-2"
      >
        {CALL_OUTCOMES.map((o) => (
          <label
            key={o}
            htmlFor={`${id}-${o}`}
            className={cn(
              choice,
              value === o ? chosen : notChosen,
              problem && 'border-destructive',
            )}
          >
            <RadioGroupItem id={`${id}-${o}`} value={o} />
            {CALL_OUTCOME_LABELS[o]}
          </label>
        ))}
      </RadioGroup>
      <FieldError id={`${id}-outcome-error`}>{problem}</FieldError>
      {replaces && <FieldDescription>{replaces}</FieldDescription>}
    </Field>
  )
}

import {
  END_NOTE_MAX,
  END_REASON_LABELS,
  END_REASONS_BY_KIND,
  type EndKind,
  type EndReason,
} from '@vento/shared'
import { Field, FieldError, FieldTitle } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { cn } from '@/lib/utils'
import { END_COPY } from './ending-words'

const choice =
  'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border px-3.5 font-medium text-[13px] transition-colors'
const chosen = 'border-selected-border bg-selected text-selected-foreground'
const notChosen = 'bg-card hover:bg-muted'

/**
 * A reason as large choices, the first one already picked (board CancelSubscription's choice at
 * the top; the reschedule sheet's too). `${id}-reason` is the group, for focus after a refusal.
 */
export function ReasonChoices<T extends string>({
  id,
  options,
  value,
  problem,
  onChange,
}: {
  id: string
  options: readonly { value: T; label: string }[]
  value: T
  problem: string | undefined
  onChange: (reason: T) => void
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
        onValueChange={(v) => onChange(v as T)}
        className="grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]"
      >
        {options.map((r) => (
          <label
            key={r.value}
            htmlFor={`${id}-reason-${r.value}`}
            className={cn(choice, value === r.value ? chosen : notChosen)}
          >
            <RadioGroupItem id={`${id}-reason-${r.value}`} value={r.value} />
            {r.label}
          </label>
        ))}
      </RadioGroup>
      <FieldError id={`${id}-reason-error`}>{problem}</FieldError>
    </Field>
  )
}

/** The ending's reason: the kind's reasons. */
export function EndReasonField({
  kind,
  ...rest
}: {
  id: string
  kind: EndKind
  value: EndReason
  problem: string | undefined
  onChange: (reason: EndReason) => void
}) {
  const options = END_REASONS_BY_KIND[kind].map((r) => ({ value: r, label: END_REASON_LABELS[r] }))
  return <ReasonChoices {...rest} options={options} />
}

/** **Why?** (required): kept with the sale for approvers; ⌘↵ sends from the box. */
export function EndWhyField({
  id,
  kind,
  value,
  problem,
  onChange,
  onSend,
}: {
  id: string
  kind: EndKind
  value: string
  problem: string | undefined
  onChange: (note: string) => void
  onSend: () => void
}) {
  return (
    <LabeledField
      id={`${id}-note`}
      label={
        <>
          Why?{' '}
          <span aria-hidden className="font-normal text-muted-foreground">
            (required)
          </span>
        </>
      }
      hint={END_COPY.whyHint}
      error={problem}
    >
      <Textarea
        id={`${id}-note`}
        name="note"
        rows={3}
        required
        maxLength={END_NOTE_MAX}
        value={value}
        placeholder={
          kind === 'defaulted'
            ? 'e.g. Unreachable since October; three instalments unpaid'
            : 'e.g. The buyer is relocating and asked to cancel'
        }
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // A plain Enter is a new line.
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSend()
        }}
        {...describedBy(`${id}-note`, problem, true)}
      />
    </LabeledField>
  )
}

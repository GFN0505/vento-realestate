import {
  addMonthsKeepDay,
  RESCHEDULE_NOTE_MAX,
  RESCHEDULE_REASON_LABELS,
  RESCHEDULE_REASONS,
  RESCHEDULE_START_WITHIN_MONTHS,
  type RescheduleReason,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { ReasonChoices } from '../end-reason'
import type { RescheduleDraft, RescheduleField, RescheduleProblems } from './reschedule-values'
import { SHEET_COPY, W } from './reschedule-words'

type FieldProps = {
  id: string
  draft: RescheduleDraft
  problems: RescheduleProblems
  today: string
  onChange: (patch: Partial<RescheduleDraft>) => void
  /** Leaving a field checks it (validate on blur, never on every keystroke). */
  onLeave: (field: RescheduleField) => void
}

/** "1 Feb 2027, then the same day each month": the date read back in full, as the end sheet does. */
export function nextDueHint(on: string): string {
  const help = W.fields.nextDueHelp
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return help
  return `${formatDate(on)}, ${help.charAt(0).toLowerCase()}${help.slice(1)}`
}

const REASONS = RESCHEDULE_REASONS.map((r) => ({ value: r, label: RESCHEDULE_REASON_LABELS[r] }))

/** **New months** (1 to 60) and **Next due** (today to 12 months on), side by side from 640 px. */
export function TermFields({ id, draft, problems, today, onChange, onLeave }: FieldProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <LabeledField
        id={`${id}-months`}
        label={W.fields.months}
        hint={W.fields.monthsHelp}
        error={problems.months}
      >
        <Input
          id={`${id}-months`}
          name="months"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          maxLength={2}
          value={draft.months}
          onChange={(e) => onChange({ months: e.target.value.replace(/\D/g, '') })}
          onBlur={() => onLeave('months')}
          className="tabular-nums sm:w-32"
          {...describedBy(`${id}-months`, problems.months, true)}
        />
      </LabeledField>
      <LabeledField
        id={`${id}-nextDueOn`}
        label={W.fields.nextDue}
        hint={nextDueHint(draft.nextDueOn)}
        error={problems.nextDueOn}
      >
        <Input
          id={`${id}-nextDueOn`}
          name="nextDueOn"
          type="date"
          min={today}
          max={addMonthsKeepDay(today, RESCHEDULE_START_WITHIN_MONTHS)}
          value={draft.nextDueOn}
          onChange={(e) => onChange({ nextDueOn: e.target.value })}
          onBlur={() => onLeave('nextDueOn')}
          className="tabular-nums sm:w-48"
          {...describedBy(`${id}-nextDueOn`, problems.nextDueOn, true)}
        />
      </LabeledField>
    </div>
  )
}

/** **Reason** (three choices, as the end sheet) and **Why?** (required); ⌘↵ sends from the box. */
export function WhyFields({
  id,
  draft,
  problems,
  onChange,
  onLeave,
  onSend,
}: Omit<FieldProps, 'today'> & { onSend: () => void }) {
  return (
    <>
      <ReasonChoices<RescheduleReason>
        id={id}
        options={REASONS}
        value={draft.reason}
        problem={problems.reason}
        onChange={(reason) => onChange({ reason })}
      />
      <LabeledField
        id={`${id}-note`}
        label={
          <>
            {W.fields.why}{' '}
            <span aria-hidden className="font-normal text-muted-foreground">
              {SHEET_COPY.required}
            </span>
          </>
        }
        hint={SHEET_COPY.whyHint}
        error={problems.note}
      >
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          required
          maxLength={RESCHEDULE_NOTE_MAX}
          value={draft.note}
          placeholder={SHEET_COPY.whyPlaceholder}
          onChange={(e) => onChange({ note: e.target.value })}
          onBlur={() => onLeave('note')}
          onKeyDown={(e) => {
            // A plain Enter is a new line.
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSend()
          }}
          {...describedBy(`${id}-note`, problems.note, true)}
        />
      </LabeledField>
    </>
  )
}

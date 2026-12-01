import { DIARY_DELAY_REASON_LABELS, DIARY_DELAY_REASONS, TIME_LOST_CHIPS } from '@vento/shared'
import type { UseFormReturn } from 'react-hook-form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ChoiceChips, FieldError } from './choice-chips'
import type { DelayChoice, EntryFormValues, TimeLostChoice } from './entry-values'

const DELAYS: { value: DelayChoice; label: string }[] = [
  { value: 'none', label: 'None' },
  ...DIARY_DELAY_REASONS.map((r) => ({ value: r, label: DIARY_DELAY_REASON_LABELS[r] })),
]
const TIME: { value: TimeLostChoice; label: string }[] = [
  ...TIME_LOST_CHIPS.map((c) => ({ value: c.key, label: c.label })),
  { value: 'hours', label: 'Hours' },
]

/** Any delays? A reason, then the time lost (1 h, 2 h, half day = 4 h, full day = 8 h, hours). */
export function DelayField({ form }: { form: UseFormReturn<EntryFormValues> }) {
  const delay = form.watch('delay')
  const timeLost = form.watch('timeLost')
  const errors = form.formState.errors
  const options = () => ({ shouldDirty: true, shouldValidate: form.formState.isSubmitted })

  return (
    <div className="flex flex-col gap-4">
      <ChoiceChips
        legend="Any delays?"
        grid
        choices={DELAYS}
        value={delay}
        onChange={(v) => form.setValue('delay', v, options())}
      />
      {delay !== 'none' && (
        <>
          <ChoiceChips
            legend="Time lost"
            choices={TIME}
            value={timeLost}
            onChange={(v) => form.setValue('timeLost', v, options())}
            invalid={Boolean(errors.timeLost)}
            describedBy={errors.timeLost ? 'diary-time-error' : undefined}
          />
          <FieldError id="diary-time-error" message={errors.timeLost?.message} />
          {timeLost === 'hours' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="diary-hours" className="text-muted-foreground text-xs">
                Hours lost (in halves, e.g. 3.5)
              </label>
              <Input
                id="diary-hours"
                inputMode="decimal"
                autoComplete="off"
                className="w-28 tabular-nums"
                aria-invalid={errors.hours ? true : undefined}
                aria-describedby={errors.hours ? 'diary-hours-error' : undefined}
                {...form.register('hours')}
              />
              <FieldError id="diary-hours-error" message={errors.hours?.message} />
            </div>
          )}
          {delay === 'other' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="diary-delay-note" className="font-semibold text-[13px]">
                What caused it?
              </label>
              <Textarea
                id="diary-delay-note"
                rows={2}
                autoCapitalize="sentences"
                aria-invalid={errors.delayNote ? true : undefined}
                aria-describedby={errors.delayNote ? 'diary-delay-note-error' : undefined}
                {...form.register('delayNote')}
              />
              <FieldError id="diary-delay-note-error" message={errors.delayNote?.message} />
            </div>
          )}
        </>
      )}
    </div>
  )
}

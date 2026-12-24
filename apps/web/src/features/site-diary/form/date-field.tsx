import { addDays, DIARY_BACK_DAYS } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { formatDayMonth } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { useState } from 'react'
import { Controller, type UseFormReturn } from 'react-hook-form'
import { FieldError } from './choice-chips'
import type { EntryFormValues } from './entry-values'

type Choice = { day: string; label: string }

/**
 * The picker's days: today and the 7 before it. A chosen day that has slipped out of that window
 * (the form stayed open past midnight) stays listed, so the select shows what will be checked
 * and its error makes sense.
 */
export function dateChoices(today: string, value: string): Choice[] {
  const days = Array.from({ length: DIARY_BACK_DAYS + 1 }, (_, i) => addDays(today, -i))
  const label = (day: string, i: number) =>
    i === 0 ? 'Today' : i === 1 ? 'Yesterday' : formatDayMonth(day)
  const choices = days.map((day, i) => ({ day, label: label(day, i) }))
  if (value !== '' && !days.includes(value))
    choices.push({ day: value, label: formatDayMonth(value) })
  return choices
}

const ERROR_ID = 'diary-date-error'

/** "Today" with Change: today or up to 7 days back (from the day it's saved on the phone). */
export function DateField({
  form,
  today,
}: {
  form: UseFormReturn<EntryFormValues>
  today: string
}) {
  const [changing, setChanging] = useState(false)
  const error = form.formState.errors.entryOn?.message
  return (
    <Controller
      control={form.control}
      name="entryOn"
      render={({ field }) => {
        // Any day but today, or a refusal, shows the picker with its reason.
        if (!changing && field.value === today && !error) {
          return (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm">
                <span className="font-semibold text-[13px]">Date</span>
                <span className="ml-2 text-muted-foreground">Today, {formatDayMonth(today)}</span>
              </p>
              <Button
                ref={field.ref}
                type="button"
                variant="ghost"
                size="sm"
                className="max-md:h-11"
                onClick={() => setChanging(true)}
              >
                Change
              </Button>
            </div>
          )
        }
        return (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="diary-date" className="font-semibold text-[13px]">
              Date
            </label>
            <NativeSelect
              id="diary-date"
              ref={field.ref}
              name={field.name}
              value={field.value}
              onChange={(e) => field.onChange(e.target.value)}
              onBlur={field.onBlur}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? ERROR_ID : undefined}
            >
              {dateChoices(today, field.value).map((choice) => (
                <option key={choice.day} value={choice.day}>
                  {choice.label}
                </option>
              ))}
            </NativeSelect>
            <FieldError id={ERROR_ID} message={error} />
          </div>
        )
      }}
    />
  )
}

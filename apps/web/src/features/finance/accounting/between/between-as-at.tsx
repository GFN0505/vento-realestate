import { EARLIEST_DATE, EARLIEST_DATE_MESSAGE, lagosTodayIso } from '@vento/shared'
import { Input } from '@vento/ui/ui/input'
import { useState } from 'react'
import { BETWEEN_COPY } from './between-words'

/** The field's id: Show all companies hands focus here. */
export const AS_AT_ID = 'between-as-at'

/** Why a typed day isn't asked for: too early, or after today. */
function problemOf(typed: string | undefined, today: string): string | null {
  if (!typed || !/^\d{4}-\d{2}-\d{2}$/.test(typed)) return null
  if (typed < EARLIEST_DATE) return EARLIEST_DATE_MESSAGE
  if (typed > today) return BETWEEN_COPY.futureDay
  return null
}

/**
 * **As at** (today by default). A day before 1900 or after today is said in place and never asked
 * for; leaving the field with such a day (or none) puts back the day the figures are for, so the
 * field never shows a day the page isn't. Today stays out of the address.
 */
export function AsAtField({
  value,
  onChange,
}: {
  value: string
  onChange: (asAt: string | undefined) => void
}) {
  const today = lagosTodayIso()
  const [typed, setTyped] = useState<string>()
  const shown = typed ?? value
  const problem = problemOf(typed, today)
  const commit = (v: string) => {
    setTyped(v)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || problemOf(v, today)) return
    setTyped(undefined)
    onChange(v === today ? undefined : v)
  }
  return (
    <div className="relative flex flex-col gap-1.5">
      <label htmlFor={AS_AT_ID} className="font-medium text-[13px]">
        {BETWEEN_COPY.asAt}
      </label>
      <Input
        id={AS_AT_ID}
        name="asAt"
        type="date"
        min={EARLIEST_DATE}
        max={today}
        value={shown}
        onChange={(e) => commit(e.target.value)}
        onBlur={() => setTyped(undefined)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${AS_AT_ID}-error` : undefined}
        className="h-11 w-full tabular-nums sm:w-44 md:h-10"
      />
      {/* Under the field without taking room in the row, so nothing below moves. */}
      <p
        id={`${AS_AT_ID}-error`}
        role="alert"
        className="pointer-events-none absolute top-full left-0 mt-1 whitespace-nowrap text-destructive text-xs"
      >
        {problem}
      </p>
    </div>
  )
}

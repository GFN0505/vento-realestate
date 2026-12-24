import { cn } from '@vento/ui/lib/utils'
import { CheckIcon } from 'lucide-react'
import type { ReactNode } from 'react'

// The form's tap targets (board SiteDiaryMobile): one-of chips for area, delay, time lost and
// issue type, and the receive form's reasons. FilterChips' look, 44 px tall everywhere: these
// forms are used with gloves on site. Unpicked chips have the control border (3:1 against the
// page, WCAG 1.4.11); the picked one adds a tick.

type Choice<T extends string> = { value: T; label: ReactNode }

export const chipClass = (on: boolean) =>
  cn(
    'inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full border px-4 font-semibold text-sm outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring active:opacity-80',
    on
      ? 'border-selected-border bg-selected text-selected-foreground'
      : 'border-control-border bg-card text-foreground hover:bg-muted',
  )

export function ChoiceChips<T extends string>({
  legend,
  choices,
  value,
  onChange,
  grid = false,
  invalid = false,
  describedBy,
}: {
  legend: ReactNode
  choices: readonly Choice<T>[]
  value: T
  onChange: (value: T) => void
  /** Three to a row (delays), instead of wrapping chips. */
  grid?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
    >
      <legend className="mb-2 font-semibold text-[13px]">{legend}</legend>
      <div className={cn(grid ? 'grid grid-cols-3 gap-2 sm:grid-cols-4' : 'flex flex-wrap gap-2')}>
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            aria-pressed={choice.value === value}
            onClick={() => onChange(choice.value)}
            className={cn(chipClass(choice.value === value), grid && 'rounded-[10px] px-2')}
          >
            {/* Picked reads by shape too, never by colour alone. */}
            {choice.value === value && <CheckIcon aria-hidden className="-ml-1 size-4 shrink-0" />}
            {choice.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** An inline error under a field, linked by id. */
export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} className="text-destructive text-xs leading-snug">
      {message}
    </p>
  )
}

import { cn } from '@vento/ui/lib/utils'
import { CheckIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { pickChip } from './pick-chip'

/*
 * The vendor sheets' chip groups. A one-of group (Kind, Body) is a radio group of real radio
 * inputs, so arrow keys move through it as screen readers expect; a many-of group (Works as,
 * Trades) is toggle buttons with a tick on the picked ones. Legends read like field labels.
 */

/** The same look as FieldLabel, for a group's legend. */
export const LEGEND =
  'mb-2 flex w-full items-baseline justify-between gap-2 font-semibold text-muted-foreground text-xs leading-none'

type Option<T extends string> = { value: T; label: ReactNode }

type GroupProps = {
  id: string
  legend: string
  hint?: string
  error?: string
  children: ReactNode
}

function Group({ id, legend, hint, error, children }: GroupProps) {
  return (
    <fieldset
      id={id}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      className="flex min-w-0 flex-col gap-2"
    >
      <legend className={LEGEND}>
        {legend}
        {hint && <span className="font-normal">{hint}</span>}
      </legend>
      <div className="flex flex-wrap gap-2">{children}</div>
      {error && (
        <p id={`${id}-error`} className="text-[13px] text-destructive leading-snug">
          {error}
        </p>
      )}
    </fieldset>
  )
}

export function RadioChips<T extends string>({
  options,
  value,
  onChange,
  ...group
}: Omit<GroupProps, 'children'> & {
  options: readonly Option<T>[]
  value: T | ''
  onChange: (value: T) => void
}) {
  return (
    <Group {...group}>
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            pickChip(value === o.value),
            'relative cursor-pointer has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
          )}
        >
          <input
            type="radio"
            name={group.id}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            // Invisible but over the whole chip, so a tap or click lands on the radio itself.
            className="absolute inset-0 cursor-pointer opacity-0"
          />
          {value === o.value && <CheckIcon aria-hidden className="size-4" />}
          {o.label}
        </label>
      ))}
    </Group>
  )
}

export function ToggleChips<T extends string>({
  options,
  values,
  onToggle,
  max,
  ...group
}: Omit<GroupProps, 'children'> & {
  options: readonly Option<T>[]
  values: readonly T[]
  onToggle: (value: T) => void
  /** Picked this many, the rest are off until one is dropped. */
  max?: number
}) {
  const full = max !== undefined && values.length >= max
  return (
    <Group {...group}>
      {options.map((o) => {
        const on = values.includes(o.value)
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={!on && full}
            onClick={() => onToggle(o.value)}
            className={cn(pickChip(on), 'disabled:opacity-50')}
          >
            {on && <CheckIcon aria-hidden className="size-4" />}
            {o.label}
          </button>
        )
      })}
    </Group>
  )
}

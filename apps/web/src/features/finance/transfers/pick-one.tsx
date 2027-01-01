import { cn } from '@vento/ui/lib/utils'
import { Field, FieldError, FieldTitle } from '@vento/ui/ui/field'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import type { Ref } from 'react'

type Props<T extends string> = {
  id: string
  title: string
  options: readonly { value: T; label: string }[]
  value: T | ''
  onChange: (value: T) => void
  error?: string | null
  /** The first radio, for focus on a refusal. */
  firstRef?: Ref<HTMLButtonElement>
}

/**
 * One of a fixed list, each a 44 px row on phones (Not in the bank's reason, Paid twice?'s
 * outcome). Arrow keys move through it; the error is linked to the group. A missing choice
 * reddens the rings and the error line only: the choices themselves stay readable.
 */
export function PickOne<T extends string>(p: Props<T>) {
  return (
    <Field>
      <FieldTitle id={`${p.id}-title`}>{p.title}</FieldTitle>
      <RadioGroup
        aria-labelledby={`${p.id}-title`}
        aria-invalid={!!p.error}
        aria-describedby={p.error ? `${p.id}-error` : undefined}
        value={p.value}
        onValueChange={(v) => p.onChange(v as T)}
        className="gap-0"
      >
        {p.options.map((o, i) => (
          <label
            key={o.value}
            htmlFor={`${p.id}-${o.value}`}
            className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-[13px] leading-snug md:min-h-9"
          >
            <RadioGroupItem
              id={`${p.id}-${o.value}`}
              value={o.value}
              ref={i === 0 ? p.firstRef : undefined}
              className={cn('mt-px', p.error && 'border-destructive')}
            />
            {o.label}
          </label>
        ))}
      </RadioGroup>
      <FieldError id={`${p.id}-error`}>{p.error}</FieldError>
    </Field>
  )
}

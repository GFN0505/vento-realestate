import { dialCountry } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import type { BuyerFields } from './buyer-values'
import { countryOptions } from './country-options'

type Props = {
  id: string
  phoneCountry: string
  phoneNational: string
  onChange: (patch: Pick<Partial<BuyerFields>, 'phoneCountry' | 'phoneNational'>) => void
  onBlur: () => void
  error: string | undefined
  disabled?: boolean
  /** The Send application form sheet asks "Their phone (optional)". */
  label?: string
}

const dialOf = (code: string) => countryOptions().all.get(code)?.dial ?? ''

const PLACEHOLDERS: Record<string, string> = { NG: '803 123 4567', GB: '7911 123456' }

/**
 * Phone (WhatsApp): the country code, then the number (stored in E.164, plan §2). A number pasted
 * with its own code ("+44 7911 123456") moves the code into the picker when the field is left.
 */
export function PhoneField({
  id,
  phoneCountry,
  phoneNational,
  onChange,
  onBlur,
  error,
  disabled,
  label = 'Phone (WhatsApp)',
}: Props) {
  const { common, rest } = countryOptions()
  const option = (c: { code: string; dial: string; name: string }) => (
    <option key={c.code} value={c.code}>
      {c.name} (+{c.dial})
    </option>
  )
  function leave() {
    const typed = phoneNational.trim()
    if (typed.startsWith('+')) {
      const digits = `+${typed.replace(/\D/g, '')}`
      const country = dialCountry(digits)
      if (country) {
        onChange({
          phoneCountry: country.code,
          phoneNational: digits.slice(1 + country.dial.length),
        })
      }
    }
    onBlur()
  }
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={`${id}-phone`}>{label}</FieldLabel>
      <div className="flex gap-2">
        {/* Closed, the picker shows only "+234" so it fits a 375 px phone; open, the list names
            each country. The select stays on top and takes every tap and key. */}
        <div className="relative w-[6.5rem] shrink-0">
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-3 z-10 flex items-center text-base text-foreground tabular-nums md:text-sm"
          >
            +{dialOf(phoneCountry)}
          </span>
          <NativeSelect
            id={`${id}-phoneCountry`}
            aria-label="Country code"
            value={phoneCountry}
            disabled={disabled}
            onChange={(e) => onChange({ phoneCountry: e.target.value })}
            onBlur={leave}
            className="text-transparent [&_option]:text-foreground"
          >
            <optgroup label="Common">{common.map(option)}</optgroup>
            <optgroup label="All countries">{rest.map(option)}</optgroup>
          </NativeSelect>
        </div>
        <Input
          id={`${id}-phone`}
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={phoneNational}
          disabled={disabled}
          placeholder={PLACEHOLDERS[phoneCountry] ?? 'Phone number'}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-phone-error` : undefined}
          className="min-w-0 flex-1 tabular-nums"
          onChange={(e) => onChange({ phoneNational: e.target.value })}
          onBlur={leave}
        />
      </div>
      <FieldError id={`${id}-phone-error`}>{error}</FieldError>
    </Field>
  )
}

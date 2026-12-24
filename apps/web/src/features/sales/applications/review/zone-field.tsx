import { countryName, zonesFor } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import type { RefObject } from 'react'
import { zoneLabel } from '@/features/sales/buyers/country-options'

type Props = {
  country: string
  value: string
  onChange: (zone: string) => void
  error: string | undefined
  selectRef: RefObject<HTMLSelectElement | null>
  disabled: boolean
}

/**
 * The buyer's time zone, for a country with several (US, Canada, Australia…): the Add buyer
 * sheet's select, asked before Accept so their local time is right.
 */
export function ZoneField({ country, value, onChange, error, selectRef, disabled }: Props) {
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor="review-zone">Time zone</FieldLabel>
      <NativeSelect
        id="review-zone"
        ref={selectRef}
        value={value}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby="review-zone-hint"
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="" disabled>
          Choose their time zone
        </option>
        {zonesFor(country).map((z) => (
          <option key={z} value={z}>
            {zoneLabel(z)}
          </option>
        ))}
      </NativeSelect>
      {error ? (
        <FieldError id="review-zone-hint">{error}</FieldError>
      ) : (
        <FieldDescription id="review-zone-hint">
          {countryName(country)} has several. It sets their local time on their page.
        </FieldDescription>
      )}
    </Field>
  )
}

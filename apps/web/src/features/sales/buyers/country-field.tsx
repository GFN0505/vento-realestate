import { defaultCurrency, needsTimeZone, segmentLabel, segmentOf, zonesFor } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { countryOptions, zoneLabel } from './country-options'

type Props = {
  id: string
  country: string
  timeZone: string
  onCountry: (country: string) => void
  onTimeZone: (zone: string) => void
  problems: { country?: string; timeZone?: string }
  disabled?: boolean
}

/** "Diaspora · UK · usually pays in GBP", "Local": the segment the API will work out. */
export function segmentHint(country: string): string | null {
  const segment = segmentLabel(segmentOf(country))
  if (!segment) return null
  const currency = defaultCurrency(country)
  return currency === 'NGN' ? segment : `${segment} · usually pays in ${currency}`
}

/**
 * Country of residence, with the segment it gives, and the time zone only for countries with
 * several (owner answer 7). Native selects: phones open their own searchable picker.
 */
export function CountryField({
  id,
  country,
  timeZone,
  onCountry,
  onTimeZone,
  problems,
  disabled,
}: Props) {
  const { common, rest } = countryOptions()
  const hint = segmentHint(country)
  const zones = needsTimeZone(country) ? zonesFor(country) : []
  const option = (c: { code: string; name: string }) => (
    <option key={c.code} value={c.code}>
      {c.name}
    </option>
  )
  return (
    <>
      <Field data-invalid={!!problems.country}>
        <FieldLabel htmlFor={`${id}-country`}>Country of residence</FieldLabel>
        <NativeSelect
          id={`${id}-country`}
          value={country}
          disabled={disabled}
          aria-invalid={!!problems.country}
          aria-describedby={`${id}-country-hint`}
          onChange={(e) => onCountry(e.target.value)}
        >
          <option value="" disabled>
            Choose a country
          </option>
          <optgroup label="Common">{common.map(option)}</optgroup>
          <optgroup label="All countries">{rest.map(option)}</optgroup>
        </NativeSelect>
        {/* Space kept, so nothing below moves when the segment appears. */}
        <FieldDescription id={`${id}-country-hint`} className="min-h-5 font-medium text-foreground">
          {hint}
        </FieldDescription>
        <FieldError>{problems.country}</FieldError>
      </Field>
      {zones.length > 0 && (
        <Field data-invalid={!!problems.timeZone}>
          <FieldLabel htmlFor={`${id}-timeZone`}>Time zone</FieldLabel>
          <NativeSelect
            id={`${id}-timeZone`}
            value={timeZone}
            disabled={disabled}
            aria-invalid={!!problems.timeZone}
            onChange={(e) => onTimeZone(e.target.value)}
          >
            <option value="" disabled>
              Choose the buyer's time zone
            </option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {zoneLabel(z)}
              </option>
            ))}
          </NativeSelect>
          <FieldError>{problems.timeZone}</FieldError>
        </Field>
      )}
    </>
  )
}

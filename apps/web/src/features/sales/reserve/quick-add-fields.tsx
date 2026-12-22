import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { BuyerField, BuyerFields, BuyerProblems } from '../buyers/buyer-values'
import { CountryField } from '../buyers/country-field'
import { PhoneField } from '../buyers/phone-field'

type Props = {
  id: string
  fields: BuyerFields
  set: (patch: Partial<BuyerFields>) => void
  problems: BuyerProblems
  /** A field left once: the duplicate check asks about it. */
  onLeave?: (field: BuyerField) => void
}

/** A buyer added on the spot: name, phone (WhatsApp) and country; the rest can follow on their page. */
export function QuickAddFields({ id, fields: f, set, problems, onLeave }: Props) {
  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={!!problems.name}>
        <FieldLabel htmlFor={`${id}-name`}>Full name</FieldLabel>
        <Input
          id={`${id}-name`}
          name="name"
          autoComplete="off"
          autoCapitalize="words"
          maxLength={120}
          value={f.name}
          onChange={(e) => set({ name: e.target.value })}
          aria-invalid={!!problems.name}
        />
        <FieldError>{problems.name}</FieldError>
      </Field>
      <PhoneField
        id={`${id}-phone`}
        phoneCountry={f.phoneCountry}
        phoneNational={f.phoneNational}
        onChange={set}
        onBlur={() => onLeave?.('phone')}
        error={problems.phone}
      />
      <CountryField
        id={`${id}-country`}
        country={f.country}
        timeZone={f.timeZone}
        onCountry={(country) => set({ country, timeZone: '' })}
        onTimeZone={(timeZone) => set({ timeZone })}
        problems={problems}
      />
    </div>
  )
}

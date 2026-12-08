import type { ContactDetail } from '@vento/shared'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { BuyerFields, BuyerProblems } from './buyer-values'
import { CountryField } from './country-field'

type Props = {
  id: string
  contact: ContactDetail
  fields: BuyerFields
  set: (patch: Partial<BuyerFields>) => void
  problems: BuyerProblems
}

/**
 * Add as buyer: a contact who already exists (a vendor, say) gains the buyer role. Their name
 * and phone stay as they are (owner answer 13); the sheet asks only for what a buyer needs and
 * they lack: where they live, and an email if there's none.
 */
export function AddRoleFields({ id, contact, fields: f, set, problems }: Props) {
  return (
    <>
      <CountryField
        id={id}
        country={f.country}
        timeZone={f.timeZone}
        onCountry={(country) => set({ country, timeZone: '' })}
        onTimeZone={(timeZone) => set({ timeZone })}
        problems={problems}
        disabled={contact.country !== null}
      />
      <Field data-invalid={!!problems.city}>
        <FieldLabel htmlFor={`${id}-city`}>City (optional)</FieldLabel>
        <Input
          id={`${id}-city`}
          value={f.city}
          disabled={contact.city !== null}
          autoComplete="off"
          aria-invalid={!!problems.city}
          onChange={(e) => set({ city: e.target.value })}
        />
        <FieldError>{problems.city}</FieldError>
      </Field>
      {!contact.email && (
        <Field data-invalid={!!problems.email}>
          <FieldLabel htmlFor={`${id}-email`}>Email (optional)</FieldLabel>
          <Input
            id={`${id}-email`}
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            value={f.email}
            aria-invalid={!!problems.email}
            onChange={(e) => set({ email: e.target.value })}
          />
          <FieldError>{problems.email}</FieldError>
        </Field>
      )}
    </>
  )
}

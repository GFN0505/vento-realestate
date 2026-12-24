import { idTypeExpires, KYC_ID_TYPE_LABELS, KYC_ID_TYPES, type KycIdType } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { todayInLagos } from '@vento/ui/lib/format'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import type { RefObject } from 'react'
import { countryOptions } from '@/features/sales/buyers/country-options'
import { RadioChips } from '@/features/vendors/pick-chips'
import { IdNumberField } from './id-number-field'
import type { KycFields, KycProblems } from './kyc-values'

type Props = {
  id: string
  fields: KycFields
  set: (patch: Partial<KycFields>) => void
  problems: KycProblems
  masked: string | null
  replacing: boolean
  onReplace: (on: boolean) => void
  idRef: RefObject<HTMLInputElement | null>
  onTyped: (typed: boolean) => void
  onIdBlur: () => void
}

/** The ID: type (segmented), number, issuing country for a passport, expiry where it has one. */
export function IdFields({
  id,
  fields: f,
  set,
  problems,
  masked,
  replacing,
  onReplace,
  idRef,
  onTyped,
  onIdBlur,
}: Props) {
  const { common, rest } = countryOptions()
  const expired = f.idExpiresOn !== '' && f.idExpiresOn < todayInLagos()
  return (
    <>
      <RadioChips<KycIdType>
        id={`${id}-idType`}
        legend="ID type"
        options={KYC_ID_TYPES.map((t) => ({ value: t, label: KYC_ID_TYPE_LABELS[t] }))}
        value={f.idType}
        onChange={(idType) =>
          set({
            idType,
            // Most buyers' passports are Nigerian: the likely answer, changeable.
            idIssuingCountry:
              idType === 'passport' ? f.idIssuingCountry || 'NG' : f.idIssuingCountry,
          })
        }
        error={problems.idType}
      />
      <IdNumberField
        id={id}
        idType={f.idType}
        masked={masked}
        replacing={replacing}
        onReplace={onReplace}
        inputRef={idRef}
        onTyped={onTyped}
        onBlur={onIdBlur}
        error={problems.idNumber}
      />
      {(f.idType === 'passport' || idTypeExpires(f.idType || null)) && (
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
          {f.idType === 'passport' && (
            <Field data-invalid={!!problems.idIssuingCountry}>
              <FieldLabel htmlFor={`${id}-idIssuingCountry`}>Issuing country</FieldLabel>
              <NativeSelect
                id={`${id}-idIssuingCountry`}
                value={f.idIssuingCountry}
                aria-invalid={!!problems.idIssuingCountry}
                onChange={(e) => set({ idIssuingCountry: e.target.value })}
              >
                <option value="" disabled>
                  Choose a country
                </option>
                <optgroup label="Common">
                  {common.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All countries">
                  {rest.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              </NativeSelect>
              <FieldError>{problems.idIssuingCountry}</FieldError>
            </Field>
          )}
          <Field data-invalid={!!problems.idExpiresOn}>
            <FieldLabel htmlFor={`${id}-idExpiresOn`}>ID expires</FieldLabel>
            <Input
              id={`${id}-idExpiresOn`}
              type="date"
              value={f.idExpiresOn}
              aria-invalid={!!problems.idExpiresOn}
              aria-describedby={expired ? `${id}-idExpiresOn-note` : undefined}
              onChange={(e) => set({ idExpiresOn: e.target.value })}
            />
            {expired && (
              <FieldDescription id={`${id}-idExpiresOn-note`} className="text-status-amber-fg">
                This ID has expired. You can save it, but it can't be verified until the buyer gives
                a new one.
              </FieldDescription>
            )}
            <FieldError>{problems.idExpiresOn}</FieldError>
          </Field>
        </div>
      )}
    </>
  )
}

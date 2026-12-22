import {
  KYC_SOURCE_OF_FUNDS_LABELS,
  KYC_SOURCES_OF_FUNDS,
  type KycSourceOfFunds,
} from '@vento/shared'
import { NativeSelect } from '@/components/native-select'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { RadioChips } from '@/features/vendors/pick-chips'
import type { KycFields, KycProblems } from './kyc-values'
import { KYC_COPY } from './kyc-words'

type Props = {
  id: string
  company: boolean
  fields: KycFields
  set: (patch: Partial<KycFields>) => void
  problems: KycProblems
  /** The address is the contact's: another role's editor may own it (plan §2). */
  addressLocked: string | null
  sourceRequired: boolean
}

/** Address, occupation, source of funds and the PEP answer (spec UI copy). */
export function AboutFields({
  id,
  company,
  fields: f,
  set,
  problems,
  addressLocked,
  sourceRequired,
}: Props) {
  return (
    <>
      <Field data-invalid={!!problems.address}>
        <FieldLabel htmlFor={`${id}-address`}>
          {company ? 'Registered address' : 'Residential address'}
        </FieldLabel>
        <Textarea
          id={`${id}-address`}
          rows={2}
          autoComplete="off"
          value={f.address}
          disabled={addressLocked !== null}
          aria-invalid={!!problems.address}
          aria-describedby={addressLocked ? `${id}-address-note` : undefined}
          onChange={(e) => set({ address: e.target.value })}
        />
        {addressLocked && (
          <FieldDescription id={`${id}-address-note`}>{addressLocked}</FieldDescription>
        )}
        <FieldError>{problems.address}</FieldError>
      </Field>
      {!company && (
        <Field data-invalid={!!problems.occupation}>
          <FieldLabel htmlFor={`${id}-occupation`}>Occupation</FieldLabel>
          <Input
            id={`${id}-occupation`}
            autoComplete="off"
            autoCapitalize="sentences"
            value={f.occupation}
            placeholder="e.g. Engineer"
            aria-invalid={!!problems.occupation}
            onChange={(e) => set({ occupation: e.target.value })}
          />
          <FieldError>{problems.occupation}</FieldError>
        </Field>
      )}
      <Field data-invalid={!!problems.sourceOfFunds}>
        <FieldLabel htmlFor={`${id}-sourceOfFunds`}>
          {sourceRequired ? 'Source of funds' : 'Source of funds (optional)'}
        </FieldLabel>
        <NativeSelect
          id={`${id}-sourceOfFunds`}
          value={f.sourceOfFunds}
          aria-invalid={!!problems.sourceOfFunds}
          aria-describedby={sourceRequired ? `${id}-sourceOfFunds-hint` : undefined}
          onChange={(e) => set({ sourceOfFunds: e.target.value as KycSourceOfFunds | '' })}
        >
          <option value="">Not given yet</option>
          {KYC_SOURCES_OF_FUNDS.map((s) => (
            <option key={s} value={s}>
              {KYC_SOURCE_OF_FUNDS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
        {sourceRequired && (
          <FieldDescription id={`${id}-sourceOfFunds-hint`}>
            {KYC_COPY.sourceAsked}
          </FieldDescription>
        )}
        <FieldError>{problems.sourceOfFunds}</FieldError>
      </Field>
      {f.sourceOfFunds === 'other' && (
        <Field data-invalid={!!problems.sourceOfFundsNote}>
          <FieldLabel htmlFor={`${id}-sourceOfFundsNote`}>Tell us more</FieldLabel>
          <Textarea
            id={`${id}-sourceOfFundsNote`}
            rows={2}
            value={f.sourceOfFundsNote}
            aria-invalid={!!problems.sourceOfFundsNote}
            onChange={(e) => set({ sourceOfFundsNote: e.target.value })}
          />
          <FieldError>{problems.sourceOfFundsNote}</FieldError>
        </Field>
      )}
      <RadioChips<'yes' | 'no'>
        id={`${id}-pep`}
        legend={company ? KYC_COPY.pepDirector : KYC_COPY.pepPerson}
        options={[
          { value: 'no', label: 'No' },
          { value: 'yes', label: 'Yes' },
        ]}
        value={f.pep === null ? '' : f.pep ? 'yes' : 'no'}
        onChange={(v) => set({ pep: v === 'yes' })}
        error={problems.pep}
      />
      {f.pep && (
        <Field data-invalid={!!problems.pepNote}>
          <FieldLabel htmlFor={`${id}-pepNote`}>
            Which public role, and what checks did you do?
          </FieldLabel>
          <Textarea
            id={`${id}-pepNote`}
            rows={2}
            value={f.pepNote}
            aria-invalid={!!problems.pepNote}
            onChange={(e) => set({ pepNote: e.target.value })}
          />
          <FieldError>{problems.pepNote}</FieldError>
        </Field>
      )}
    </>
  )
}

import { CONTACT_KIND_LABELS, type ContactKind } from '@vento/shared'
import type { ReactNode } from 'react'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { RadioChips } from '@/features/vendors/pick-chips'
import type { BuyerField, BuyerFields, BuyerProblems } from './buyer-values'
import { CountryField } from './country-field'
import { PhoneField } from './phone-field'

type Props = {
  id: string
  /** Kind is chosen when adding; an edit shows the rest. */
  adding: boolean
  fields: BuyerFields
  set: (patch: Partial<BuyerFields>) => void
  problems: BuyerProblems
  /** A field was left: the duplicate check may ask about it. */
  onLeave: (field: BuyerField) => void
  /** Shared fields another role's editor owns (plan §2): shown, not editable. */
  locked: boolean
  /** The duplicate panel, under phone and email. */
  duplicates: ReactNode
}

const KINDS: readonly ContactKind[] = ['individual', 'company']

/** Add / Edit buyer's fields (pattern: side sheet; plan §8), one column, in the order typed. */
export function BuyerFieldsView({
  id,
  adding,
  fields: f,
  set,
  problems,
  onLeave,
  locked,
  duplicates,
}: Props) {
  const company = f.kind === 'company'
  const text = (k: 'name' | 'rcNumber' | 'email' | 'city', label: string, extra: object = {}) => (
    <Field data-invalid={!!problems[k]}>
      <FieldLabel htmlFor={`${id}-${k}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${k}`}
        name={k}
        value={f[k]}
        disabled={locked}
        autoComplete="off"
        aria-invalid={!!problems[k]}
        aria-describedby={problems[k] ? `${id}-${k}-error` : undefined}
        onChange={(e) => set({ [k]: e.target.value })}
        onBlur={() => onLeave(k)}
        {...extra}
      />
      <FieldError id={`${id}-${k}-error`}>{problems[k]}</FieldError>
    </Field>
  )
  return (
    <>
      {adding && (
        <RadioChips
          id={`${id}-kind`}
          legend="Buyer is a"
          options={KINDS.map((k) => ({ value: k, label: CONTACT_KIND_LABELS[k] }))}
          value={f.kind}
          onChange={(kind) => set({ kind })}
          error={problems.kind}
        />
      )}
      {text('name', company ? 'Company name' : 'Full name', {
        autoCapitalize: 'words',
        placeholder: company ? 'e.g. Ebube Holdings Ltd' : 'e.g. Ifeoma Nnaji',
      })}
      {company &&
        text('rcNumber', 'RC number', {
          spellCheck: false,
          inputMode: 'numeric',
          placeholder: 'e.g. RC 1567234',
          className: 'tabular-nums',
        })}
      <PhoneField
        id={id}
        phoneCountry={f.phoneCountry}
        phoneNational={f.phoneNational}
        onChange={set}
        onBlur={() => onLeave('phone')}
        error={problems.phone}
        disabled={locked}
      />
      {text('email', 'Email (optional)', {
        type: 'email',
        inputMode: 'email',
        autoCapitalize: 'none',
        autoCorrect: 'off',
        spellCheck: false,
        placeholder: 'e.g. ifeoma.nnaji@gmail.com',
      })}
      <div aria-live="polite" className="empty:hidden">
        {duplicates}
      </div>
      <CountryField
        id={id}
        country={f.country}
        timeZone={f.timeZone}
        onCountry={(country) => set({ country, timeZone: '' })}
        onTimeZone={(timeZone) => set({ timeZone })}
        problems={problems}
        disabled={locked}
      />
      {text('city', 'City (optional)', { placeholder: 'e.g. Manchester' })}
      <Field data-invalid={!!problems.address}>
        <FieldLabel htmlFor={`${id}-address`}>
          {company ? 'Registered address (optional)' : 'Address (optional)'}
        </FieldLabel>
        <Textarea
          id={`${id}-address`}
          name="address"
          autoComplete="off"
          rows={2}
          value={f.address}
          disabled={locked}
          aria-invalid={!!problems.address}
          onChange={(e) => set({ address: e.target.value })}
        />
        <FieldError>{problems.address}</FieldError>
      </Field>
    </>
  )
}

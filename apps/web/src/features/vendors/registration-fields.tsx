import { REGISTRATION_BODIES, REGISTRATION_BODY_LABELS } from '@vento/shared'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioChips } from './pick-chips'
import type { RegistrationFields as Fields, RegistrationProblems } from './registration-values'

type Props = {
  id: string
  fields: Fields
  set: (patch: Partial<Fields>) => void
  problems: RegistrationProblems
  /** The expiry typed is before today: kept on record, and said so. */
  expiredAlready: boolean
}

/** Body (and an Other body's name), number and expiry: what's printed on the certificate. */
export function RegistrationFieldsView({ id, fields, set, problems, expiredAlready }: Props) {
  return (
    <>
      <RadioChips
        id={`${id}-body`}
        legend="Body"
        options={REGISTRATION_BODIES.map((b) => ({ value: b, label: REGISTRATION_BODY_LABELS[b] }))}
        value={fields.body}
        onChange={(body) => set({ body })}
        error={problems.body}
      />
      {fields.body === 'other' && (
        <Field data-invalid={!!problems.bodyOther}>
          <FieldLabel htmlFor={`${id}-bodyOther`}>Name of the body</FieldLabel>
          <Input
            id={`${id}-bodyOther`}
            value={fields.bodyOther}
            autoComplete="off"
            placeholder="e.g. NIOB"
            aria-invalid={!!problems.bodyOther}
            onChange={(e) => set({ bodyOther: e.target.value })}
          />
          <FieldError>{problems.bodyOther}</FieldError>
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
        <Field data-invalid={!!problems.number}>
          <FieldLabel htmlFor={`${id}-number`}>Registration number</FieldLabel>
          <Input
            id={`${id}-number`}
            value={fields.number}
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. R.12345"
            aria-invalid={!!problems.number}
            className="tabular-nums"
            onChange={(e) => set({ number: e.target.value })}
          />
          <FieldError>{problems.number}</FieldError>
        </Field>
        <Field data-invalid={!!problems.expiresOn}>
          <FieldLabel htmlFor={`${id}-expiresOn`}>Expires on</FieldLabel>
          <Input
            id={`${id}-expiresOn`}
            type="date"
            value={fields.expiresOn}
            aria-invalid={!!problems.expiresOn}
            aria-describedby={expiredAlready ? `${id}-expired` : undefined}
            className="tabular-nums"
            onChange={(e) => set({ expiresOn: e.target.value })}
          />
          {expiredAlready && !problems.expiresOn && (
            <FieldDescription id={`${id}-expired`} className="text-status-amber-fg">
              Already expired. It's kept on record, and new POs stay refused.
            </FieldDescription>
          )}
          <FieldError>{problems.expiresOn}</FieldError>
        </Field>
      </div>
    </>
  )
}

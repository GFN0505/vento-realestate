import { todayInLagos } from '@vento/ui/lib/format'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import type { TaxFieldsProps } from './vendor-tax-fields'
import { Toggle } from './vendor-tax-toggle'

/**
 * *Declared a small company* and, once ticked, *Declared on* (required, not after today). The
 * note is the rule's own first day ("From 1 Jan 2027, …"), read from Statutory rules, never typed.
 */
export function DeclaredSmall({ id, details: v, fields: f, set, problems }: TaxFieldsProps) {
  const rule = v.smallBusinessRule
    ? `${v.smallBusinessRule}. Keep the declaration with the vendor’s certificates.`
    : 'Keep the declaration with the vendor’s certificates. Your accountant decides when it applies.'
  return (
    <>
      <Toggle
        id={`${id}-small`}
        title="Declared a small company"
        note={rule}
        checked={f.smallBusiness}
        onChange={(smallBusiness) => {
          set({ smallBusiness })
          // The day is what's needed next: straight to it.
          if (smallBusiness)
            requestAnimationFrame(() => document.getElementById(`${id}-declaredOn`)?.focus())
        }}
      />
      {f.smallBusiness && (
        <Field data-invalid={problems.declaredOn ? true : undefined}>
          <FieldLabel htmlFor={`${id}-declaredOn`}>Declared on</FieldLabel>
          <Input
            id={`${id}-declaredOn`}
            name="smallCompanyDeclaredOn"
            type="date"
            max={todayInLagos()}
            value={f.declaredOn}
            onChange={(e) => set({ declaredOn: e.target.value })}
            aria-invalid={problems.declaredOn ? true : undefined}
            aria-describedby={problems.declaredOn ? `${id}-declaredOn-error` : undefined}
            className="h-11 tabular-nums md:max-w-56"
          />
          <FieldError id={`${id}-declaredOn-error`}>{problems.declaredOn}</FieldError>
        </Field>
      )}
    </>
  )
}

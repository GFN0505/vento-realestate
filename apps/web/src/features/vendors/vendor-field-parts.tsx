import type { ComponentProps, ReactNode } from 'react'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { VendorFields, VendorProblems } from './vendor-values'

/** The vendor sheet's one-line text fields. */

export type TextProps = {
  id: string
  k: 'phone' | 'email' | 'rcNumber' | 'paymentTerms'
  label: string
  f: VendorFields
  set: (patch: Partial<VendorFields>) => void
  problems: VendorProblems
  after?: ReactNode
} & Pick<ComponentProps<'input'>, 'type' | 'inputMode' | 'autoComplete' | 'placeholder'>

export function Text({ id, k, label, f, set, problems, after, ...input }: TextProps) {
  const fieldId = `${id}-${k}`
  return (
    <Field data-invalid={!!problems[k]}>
      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
      <Input
        id={fieldId}
        name={k}
        value={f[k]}
        spellCheck={k === 'paymentTerms'}
        autoCapitalize={k === 'email' ? 'none' : undefined}
        aria-invalid={!!problems[k]}
        className={k === 'rcNumber' || k === 'phone' ? 'tabular-nums' : undefined}
        onChange={(e) => set({ [k]: e.target.value })}
        {...input}
      />
      <FieldError>
        {problems[k] && (
          <>
            {problems[k]} {after}
          </>
        )}
      </FieldError>
    </Field>
  )
}

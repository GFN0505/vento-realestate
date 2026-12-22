import type { ReactNode } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'

/*
 * What Sales' sheets share: a labelled field with its hint and inline error, and the shared
 * schemas' issues turned into per-field problems (zod isn't a web dependency).
 */

/** A zod error's issues, as the shared schemas return them. */
export type Issues = { issues: readonly { path: readonly PropertyKey[]; message: string }[] }

/** The first message per path, joined with "." ("rows.0.from"). */
export function problemsOf(error: Issues): Record<string, string> {
  const problems: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.')
    if (!problems[key]) problems[key] = issue.message
  }
  return problems
}

/**
 * Focuses `${formId}-${key}` (or `key` itself with an empty formId, for fields with their own
 * ids) for the first key in `order` with a problem, on the next frame.
 */
export function focusFirst(formId: string, order: readonly string[], problems: object): void {
  const first = order.find((k) => (problems as Record<string, unknown>)[k])
  if (!first) return
  requestAnimationFrame(() => {
    const el = document.getElementById(formId ? `${formId}-${first}` : first)
    el?.scrollIntoView({ block: 'center' })
    el?.focus({ preventScroll: true })
  })
}

/** A label above its control, an optional hint, and the error under it (linked by id). */
export function LabeledField({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string
  label: ReactNode
  hint?: ReactNode
  error?: string | null
  children: ReactNode
  className?: string
}) {
  return (
    <Field data-invalid={error ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {hint && !error && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  )
}

/** aria props for a control inside LabeledField. */
export const describedBy = (id: string, error?: string | null, hint?: boolean) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
})

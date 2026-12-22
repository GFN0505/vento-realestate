import { KYC_NOTE_MAX } from '@vento/shared'
import type { RefObject } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'

type Props = {
  id: string
  label: string
  hint?: string
  value: string
  onChange: (value: string) => void
  error: string | null
  inputRef?: RefObject<HTMLTextAreaElement | null>
}

/** The decision dialogs' note: AML evidence, kept with the review and never in the audit trail. */
export function NoteField({ id, label, hint, value, onChange, error, inputRef }: Props) {
  // The error replaces the hint rather than repeating it.
  const showHint = hint && !error
  const described = [showHint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        id={id}
        ref={inputRef}
        rows={3}
        maxLength={KYC_NOTE_MAX}
        value={value}
        aria-invalid={!!error}
        aria-describedby={described || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {showHint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  )
}

import type { KycIdType } from '@vento/shared'
import { type RefObject, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

type Props = {
  id: string
  idType: KycIdType | ''
  /** "•••••3921" once saved; null before. */
  masked: string | null
  /** Typing a number: always before one is saved, after **Replace number** once it is. */
  replacing: boolean
  onReplace: (on: boolean) => void
  /** The input itself: its value is read once, at save, and never copied into state. */
  inputRef: RefObject<HTMLInputElement | null>
  /** Whether anything is typed (for the unsaved-changes guard), never what. */
  onTyped: (typed: boolean) => void
  onBlur: () => void
  error: string | undefined
}

const HINTS: Record<KycIdType, string> = {
  nin: '11 digits',
  passport: 'As printed: 6 to 12 letters and digits',
  drivers_licence: 'As printed: 5 to 20 letters and digits',
}

/**
 * ID number (decision 0041): typed into a plain uncontrolled input that browsers and password
 * managers are asked not to remember, checked on blur by its rules (the message never repeats
 * it), and read only when saving. Once saved it shows as "•••••3921" with **Replace number**.
 */
export function IdNumberField({
  id,
  idType,
  masked,
  replacing,
  onReplace,
  inputRef,
  onTyped,
  onBlur,
  error,
}: Props) {
  const fieldId = `${id}-idNumber`
  // Focus follows the person's own choice: into the new input after Replace number, back to
  // Replace number after Keep (never on first render, which would pop a phone's keyboard).
  const moved = useRef<'input' | 'replace' | null>(null)
  const replaceRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (moved.current === 'input' && replacing) inputRef.current?.focus()
    if (moved.current === 'replace' && !replacing) replaceRef.current?.focus()
    moved.current = null
  }, [replacing, inputRef])
  if (masked && !replacing) {
    return (
      <Field>
        <FieldLabel htmlFor={fieldId}>ID number</FieldLabel>
        <div className="flex items-center gap-2">
          <output
            id={fieldId}
            className="flex h-12 min-w-0 flex-1 items-center rounded-md border border-input bg-muted/40 px-3 font-medium text-base tabular-nums tracking-wide md:h-10 md:text-sm"
          >
            {masked}
          </output>
          <Button
            key="replace"
            ref={replaceRef}
            type="button"
            variant="outline"
            onClick={() => {
              moved.current = 'input'
              onReplace(true)
            }}
            className="h-12 md:h-10"
          >
            Replace number
          </Button>
        </div>
        <FieldDescription>Only the last four are ever shown.</FieldDescription>
      </Field>
    )
  }
  const describedBy = [`${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(' ')
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={fieldId}>ID number</FieldLabel>
      <div className="flex items-center gap-2">
        <Input
          id={fieldId}
          ref={inputRef}
          type="text"
          defaultValue=""
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          inputMode={idType === 'nin' ? 'numeric' : 'text'}
          maxLength={40}
          data-1p-ignore
          data-lpignore="true"
          data-form-type="other"
          aria-invalid={!!error}
          aria-describedby={describedBy}
          className="min-w-0 flex-1 tabular-nums tracking-wide"
          onChange={(e) => onTyped(e.target.value.trim() !== '')}
          onBlur={onBlur}
        />
        {masked && (
          <Button
            key="keep"
            type="button"
            variant="ghost"
            onClick={() => {
              if (inputRef.current) inputRef.current.value = ''
              moved.current = 'replace'
              onTyped(false)
              onReplace(false)
            }}
            className="h-12 md:h-10"
          >
            Keep {masked}
          </Button>
        )}
      </div>
      <FieldDescription id={`${fieldId}-hint`}>
        {idType ? HINTS[idType] : 'Choose the ID type first'}
      </FieldDescription>
      <FieldError id={`${fieldId}-error`}>{error}</FieldError>
    </Field>
  )
}

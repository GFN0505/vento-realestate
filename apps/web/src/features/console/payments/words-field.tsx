import { paystackCustomerMessage } from '@vento/shared/console'
import { cn } from '@vento/ui/lib/utils'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { useId, useState } from 'react'

/** The shared rule's own message, or null. */
export function wordsProblem(text: string): string | null {
  const parsed = paystackCustomerMessage.safeParse(text)
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Add the words')
}

/** The words companies see, with its check on blur and on Review (validate on blur). */
export function useWords(initial: string) {
  const [text, setText] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  return {
    id,
    text,
    error,
    dirty: text !== initial,
    setText(value: string) {
      setText(value)
      if (error && !wordsProblem(value)) setError(null)
    },
    blur: () => setError(wordsProblem(text)),
    /** The words to send, or null (with the field's message and focus). */
    take(): string | null {
      const problem = wordsProblem(text)
      setError(problem)
      if (problem) document.getElementById(id)?.focus()
      return problem ? null : text.trim()
    },
  }
}

type Props = {
  words: ReturnType<typeof useWords>
  label: string
  help: string
}

/** What the company sees, apart from the Reason (which only Vento Real Estate sees). */
export function WordsField({ words, label, help }: Props) {
  const helpId = `${words.id}-help`
  const errorId = `${words.id}-error`
  return (
    <Field data-invalid={!!words.error}>
      <FieldLabel htmlFor={words.id}>{label}</FieldLabel>
      <textarea
        id={words.id}
        name="customerMessage"
        value={words.text}
        rows={3}
        maxLength={200}
        required
        onChange={(event) => words.setText(event.target.value)}
        onBlur={words.blur}
        aria-invalid={!!words.error}
        aria-describedby={words.error ? `${errorId} ${helpId}` : helpId}
        className={cn(
          'min-h-[84px] w-full resize-y rounded-md border border-input bg-card px-3 py-2.5 text-base text-foreground outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground hover:border-input-hover md:text-sm',
          'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30',
          'aria-invalid:border-destructive',
        )}
      />
      <FieldError id={errorId} role="alert">
        {words.error}
      </FieldError>
      <FieldDescription id={helpId}>{help}</FieldDescription>
    </Field>
  )
}

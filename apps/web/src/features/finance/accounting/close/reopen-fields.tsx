import type { CompanyLock } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { FieldError } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import type { RefObject } from 'react'
import { CLOSE_COPY, reopenSpanText } from './close-words'

type Props = {
  id: string
  c: CompanyLock
  from: string
  reason: string
  error: string | null
  reasonRef: RefObject<HTMLTextAreaElement | null>
  onFrom: (from: string) => void
  onReason: (reason: string) => void
  onSubmit: () => void
}

/** **Reopen from** (locked months, latest first), what that reopens, and **Reason**. */
export function ReopenFields({ id, c, from, reason, error, reasonRef, ...on }: Props) {
  return (
    <form
      id={`${id}-form`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        on.onSubmit()
      }}
      className="flex flex-col gap-5"
    >
      {c.reopenable.length > 0 && c.lockedThrough && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-from`} className="font-semibold text-sm">
            {CLOSE_COPY.reopenFrom}
          </label>
          <NativeSelect
            id={`${id}-from`}
            name="from"
            value={from}
            onChange={(e) => on.onFrom(e.target.value)}
            aria-describedby={`${id}-from-what`}
          >
            {c.reopenable.map((m) => (
              <option key={m.from} value={m.from}>
                {m.label}
              </option>
            ))}
          </NativeSelect>
          <p
            id={`${id}-from-what`}
            aria-live="polite"
            className="text-[13px] text-muted-foreground"
          >
            {reopenSpanText(from, c.lockedThrough)}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-reason`} className="font-semibold text-sm">
          {CLOSE_COPY.reopenReason}
        </label>
        <Textarea
          ref={reasonRef}
          id={`${id}-reason`}
          name="reason"
          rows={3}
          required
          maxLength={500}
          autoComplete="off"
          value={reason}
          placeholder={CLOSE_COPY.reopenReasonHint}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-reason-error` : undefined}
          onChange={(event) => on.onReason(event.target.value)}
          onKeyDown={(event) => {
            // ⌘↵ goes on from the box; a plain Enter is a new line.
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) on.onSubmit()
          }}
        />
        <FieldError id={`${id}-reason-error`} role="alert">
          {error}
        </FieldError>
      </div>
    </form>
  )
}

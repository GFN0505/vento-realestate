import { type EntryDetail, lagosTodayIso, moneyText } from '@vento/shared'
import { FieldError } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import type { RefObject } from 'react'
import { entryTitle } from '../journals-words'
import type { ReverseErrors, ReverseValues } from './reverse-values'
import { REVERSE_COPY } from './reverse-words'

type Props = {
  e: EntryDetail
  id: string
  values: ReverseValues
  errors: ReverseErrors
  onChange: (patch: Partial<ReverseValues>) => void
  onSubmit: () => void
  dateRef: RefObject<HTMLInputElement | null>
  reasonRef: RefObject<HTMLTextAreaElement | null>
}

/** What's being reversed, then **Date** (today) and **Reason** (required), each with its error. */
export function ReverseForm({
  e,
  id,
  values,
  errors,
  onChange,
  onSubmit,
  dateRef,
  reasonRef,
}: Props) {
  const dateHelp = errors.on ? `${id}-on-error` : `${id}-on-hint`
  return (
    <form
      id={`${id}-form`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
      className="flex flex-col gap-5"
    >
      <dl className="flex flex-col gap-2 rounded-[10px] border px-3.5 py-3 text-[13px]">
        {[
          ['Company', e.companyName],
          ['Journal', `${entryTitle(e)} · ${e.description}`],
          ['Debits and credits', `${moneyText(e.totalNgn, 'NGN')} each, the other way round`],
        ].map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 text-right font-medium tabular-nums [overflow-wrap:anywhere]">
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-on`} className="font-semibold text-sm">
          {REVERSE_COPY.date}
        </label>
        <Input
          ref={dateRef}
          id={`${id}-on`}
          name="on"
          type="date"
          required
          min={e.entryDate}
          max={lagosTodayIso()}
          value={values.on}
          onChange={(event) => onChange({ on: event.target.value })}
          aria-invalid={errors.on ? true : undefined}
          aria-describedby={dateHelp}
          className="h-11 w-full tabular-nums sm:w-48 md:h-11"
        />
        {errors.on ? (
          <FieldError id={`${id}-on-error`} role="alert">
            {errors.on}
          </FieldError>
        ) : (
          <p id={`${id}-on-hint`} className="text-muted-foreground text-xs">
            {REVERSE_COPY.dateHint}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-reason`} className="font-semibold text-sm">
          {REVERSE_COPY.reason}
        </label>
        <Textarea
          ref={reasonRef}
          id={`${id}-reason`}
          name="reason"
          rows={3}
          required
          maxLength={500}
          autoComplete="off"
          value={values.reason}
          placeholder={REVERSE_COPY.reasonPlaceholder}
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={errors.reason ? `${id}-reason-error` : undefined}
          onChange={(event) => onChange({ reason: event.target.value })}
          onKeyDown={(event) => {
            // ⌘↵ goes on from the box; a plain Enter is a new line.
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) onSubmit()
          }}
        />
        <FieldError id={`${id}-reason-error`} role="alert">
          {errors.reason}
        </FieldError>
      </div>
    </form>
  )
}

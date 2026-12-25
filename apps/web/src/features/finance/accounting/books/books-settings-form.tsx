import {
  type BooksRow,
  dueDateText,
  lagosTodayIso,
  VAT_ON_COSTS,
  type VatOnCosts,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { FieldError } from '@vento/ui/ui/field'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import { LoaderCircleIcon, LockIcon } from 'lucide-react'
import { type ReactNode, useId, useMemo } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { BOOKS_COPY, prefillReason, VAT_ON_COSTS_WORDS } from './books-words'
import { startOptions } from './start-options'
import type { BooksForm } from './use-books-form'

const choice =
  'flex min-h-14 cursor-pointer items-start gap-3 rounded-[10px] border px-3.5 py-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid'
const chosen = 'border-selected-border bg-selected text-selected-foreground'
const notChosen = 'bg-card hover:bg-muted'

type Props = { b: BooksRow; form: BooksForm; canEdit: boolean }

/**
 * The settings archetype's sections (label and description left, control right from md): the
 * start date (month-ends before today, pre-filled with its reason) and VAT on costs as two
 * choices. **Save** appears only when something changed.
 */
export function BooksSettingsForm({ b, form, canEdit }: Props) {
  const id = useId()
  const online = useOnline()
  const options = useMemo(
    () => startOptions(lagosTodayIso(), [b.suggestedStartOn, b.ledgerStartOn, form.values.start]),
    [b.suggestedStartOn, b.ledgerStartOn, form.values.start],
  )
  const prefilled = b.ledgerStartOn === null && form.values.start === b.suggestedStartOn
  const readOnlyStart = form.startFixed || !canEdit
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void form.save()
      }}
      className="divide-y rounded-[12px] border bg-card"
    >
      <Section
        title={BOOKS_COPY.startLabel}
        htmlFor={readOnlyStart ? undefined : `${id}-start`}
        description={BOOKS_COPY.startHint}
      >
        {readOnlyStart ? (
          <p className="flex flex-col gap-1">
            <span className="font-semibold text-sm tabular-nums">
              {b.ledgerStartOn ? dueDateText(b.ledgerStartOn) : 'Not set'}
            </span>
            {form.startFixed && (
              <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
                <LockIcon aria-hidden className="size-3.5" />
                {b.state === 'sent' ? BOOKS_COPY.startFixedSent : BOOKS_COPY.startFixed}
              </span>
            )}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {/* The select's own box holds its chevron: the width goes on a wrapper. */}
            <div className="md:max-w-56">
              <NativeSelect
                id={`${id}-start`}
                name="ledgerStartOn"
                value={form.values.start}
                aria-invalid={form.startError ? true : undefined}
                aria-describedby={form.startError ? `${id}-start-error` : `${id}-start-hint`}
                onChange={(e) => form.set({ start: e.target.value })}
                className="h-11 tabular-nums"
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {/* Reserved, so nothing below moves when the reason goes. */}
            <p id={`${id}-start-hint`} className="min-h-4 text-muted-foreground text-xs">
              {prefilled ? prefillReason(b) : ''}
            </p>
            <FieldError id={`${id}-start-error`}>{form.startError}</FieldError>
          </div>
        )}
      </Section>
      <Section title={BOOKS_COPY.vatLabel} labelId={`${id}-vat`}>
        {/* Side by side only where each card has room for its words (a container query: the
            settings column is narrow until wide desktops). */}
        <div className="@container">
          <RadioGroup
            aria-labelledby={`${id}-vat`}
            value={form.values.vat}
            onValueChange={(v) => form.set({ vat: v as VatOnCosts })}
            disabled={!canEdit}
            className="grid-cols-1 gap-2 @lg:grid-cols-2"
          >
            {VAT_ON_COSTS.map((v) => (
              <label
                key={v}
                htmlFor={`${id}-vat-${v}`}
                className={cn(choice, form.values.vat === v ? chosen : notChosen)}
              >
                <RadioGroupItem id={`${id}-vat-${v}`} value={v} className="mt-0.5" />
                <span className="flex min-w-0 flex-col gap-0.5 text-pretty">
                  <span className="font-semibold text-[13px]">{VAT_ON_COSTS_WORDS[v].label}</span>
                  {/* On the selected tint, muted grey falls under AA: the tint's own ink instead. */}
                  <span
                    className={cn(
                      'text-xs',
                      form.values.vat === v ? 'text-selected-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {VAT_ON_COSTS_WORDS[v].detail}
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </div>
      </Section>
      {canEdit && form.dirty && (
        <div className="flex flex-col gap-3 px-4 py-3 sm:px-5">
          <SaveErrorAlert error={form.error} />
          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={form.pending || !online}
              aria-busy={form.pending || undefined}
              title={online ? undefined : "You're offline. Save when you're back online."}
              className="max-md:h-11 max-md:w-full"
            >
              {form.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {BOOKS_COPY.save}
            </Button>
          </div>
        </div>
      )}
    </form>
  )
}

function Section({
  title,
  description,
  htmlFor,
  labelId,
  children,
}: {
  title: string
  description?: string
  htmlFor?: string
  labelId?: string
  children: ReactNode
}) {
  return (
    <div className="grid gap-3 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:gap-6">
      <div className="flex flex-col gap-1">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-semibold text-sm">
            {title}
          </label>
        ) : (
          <span id={labelId} className="font-semibold text-sm">
            {title}
          </span>
        )}
        {description && <p className="text-muted-foreground text-xs">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

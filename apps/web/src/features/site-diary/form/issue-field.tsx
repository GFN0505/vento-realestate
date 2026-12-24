import { ISSUE_TYPE_LABELS, ISSUE_TYPES, type IssueType } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon } from 'lucide-react'
import { useRef } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { ChoiceChips, FieldError } from './choice-chips'
import type { EntryFormValues } from './entry-values'
import type { PickedPhoto } from './use-photos'

const TYPES = ISSUE_TYPES.map((t) => ({ value: t, label: ISSUE_TYPE_LABELS[t] }))

/** Report an issue (one per entry, inside it): what kind, what's wrong, and one of its photos. */
export function IssueField({
  form,
  photos,
}: {
  form: UseFormReturn<EntryFormValues>
  photos: readonly PickedPhoto[]
}) {
  const open = form.watch('issueOpen')
  const type = form.watch('issueType')
  const errors = form.formState.errors
  const ready = photos.filter((p) => p.status === 'ready')
  const toggle = useRef<HTMLButtonElement>(null)

  /** Clears what was typed and closes the panel: Save no longer asks about an issue. */
  function removeIssue() {
    const options = { shouldDirty: true }
    form.setValue('issueType', '', options)
    form.setValue('issueText', '', options)
    form.setValue('issuePhoto', '', options)
    form.setValue('issueOpen', false, options)
    form.clearErrors(['issueType', 'issueText'])
    toggle.current?.focus()
  }

  return (
    <div className="flex flex-col gap-3 rounded-[10px] border bg-card">
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls="diary-issue"
        onClick={() => form.setValue('issueOpen', !open, { shouldDirty: true })}
        className="flex min-h-12 items-center justify-between gap-3 rounded-[10px] px-4 text-left font-semibold text-[13px] outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
      >
        Report an issue
        <ChevronDownIcon
          aria-hidden
          className={`size-4 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div id="diary-issue" className="flex flex-col gap-4 px-4 pb-4">
          <ChoiceChips
            legend="Kind of issue"
            choices={TYPES}
            value={type as IssueType}
            onChange={(v) =>
              form.setValue('issueType', v, {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              })
            }
            invalid={Boolean(errors.issueType)}
            describedBy={errors.issueType ? 'diary-issue-type-error' : undefined}
          />
          <FieldError id="diary-issue-type-error" message={errors.issueType?.message} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="diary-issue-text" className="font-semibold text-[13px]">
              What's wrong?
            </label>
            <Textarea
              id="diary-issue-text"
              rows={2}
              autoCapitalize="sentences"
              placeholder="e.g. Scaffold on Block B missing toe boards"
              aria-invalid={errors.issueText ? true : undefined}
              aria-describedby={errors.issueText ? 'diary-issue-text-error' : undefined}
              {...form.register('issueText')}
            />
            <FieldError id="diary-issue-text-error" message={errors.issueText?.message} />
          </div>
          {ready.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="diary-issue-photo" className="font-semibold text-[13px]">
                Use a photo
              </label>
              <NativeSelect id="diary-issue-photo" {...form.register('issuePhoto')}>
                <option value="">No photo</option>
                {photos.map((p, i) =>
                  p.status === 'ready' ? (
                    <option key={p.key} value={p.key}>
                      Photo {i + 1}
                    </option>
                  ) : null,
                )}
              </NativeSelect>
            </div>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 self-start text-muted-foreground max-md:h-11"
            onClick={removeIssue}
          >
            Remove issue
          </Button>
        </div>
      )}
    </div>
  )
}

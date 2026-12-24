import { ORPCError } from '@orpc/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DIARY_PHRASE_KEYS, type DiaryDetail } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import {
  apiErrorMessage,
  isAccessChanged,
  isHandledElsewhere,
  OFFLINE_SAVE_ERROR,
  toastApiErrorAt,
} from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { projectQuery } from '@/features/projects/projects-queries'
import { client } from '@/lib/orpc'
import { DIARY_TOAST } from '../diary-toast'
import { ChoiceChips, FieldError } from '../form/choice-chips'
import { DelayField } from '../form/delay-field'
import type { EntryFormValues } from '../form/entry-values'
import { focusFirstInvalid } from '../form/focus-invalid'
import { WorkField } from '../form/work-field'
import { WorkersField } from '../form/workers-field'
import { invalidateSite, refreshEntry } from './diary-queries'
import { editDays, editResolver, editValues, updateFrom } from './edit-values'
import { DIARY_COPY } from './feed-words'

type Props = { entry: DiaryDetail; guard: Guard; onDone: () => void }

/**
 * Edit, for the author within 24 hours of the entry reaching Vento Real Estate: the quick
 * entry's fields in the sheet, online only. Photos and the issue stay as they are.
 */
export function EditEntryForm({ entry, guard, onDone }: Props) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const project = useQuery(projectQuery(entry.project.id)).data
  const form = useForm<EntryFormValues>({
    resolver: editResolver(entry),
    defaultValues: editValues(entry),
    shouldFocusError: false,
  })
  const formRef = useRef<HTMLFormElement>(null)
  const [refused, setRefused] = useState(0)
  // The server's no (the 24 hours ended, someone else changed it): said here, input kept.
  const [refusal, setRefusal] = useState<string | null>(null)
  useEffect(() => {
    if (refused > 0) focusFirstInvalid(formRef.current)
  }, [refused])
  const dirty = form.formState.isDirty
  const discard = useDiscard(dirty, guard, onDone, 'entry')
  const areaId = form.watch('areaId')
  // Areas archived since stay pickable for the entry that already has one.
  const areas = [...(project?.areas ?? [])]
  if (entry.area && !areas.some((a) => a.id === entry.area?.id)) areas.push(entry.area)
  const dateError = form.formState.errors.entryOn?.message

  async function save(values: EntryFormValues) {
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR, DIARY_TOAST)
      return
    }
    setRefusal(null)
    try {
      const saved = await client.projects.diary.update(updateFrom(entry, values))
      discard.saved()
      refreshEntry(queryClient, saved)
      toast.success(DIARY_COPY.saved, DIARY_TOAST)
      onDone()
    } catch (error) {
      if (isHandledElsewhere(error) || isAccessChanged(error)) toastApiErrorAt(error, DIARY_TOAST)
      else setRefusal(apiErrorMessage(error))
      // Someone changed it meanwhile, or the day passed: show the entry as it is now.
      if (error instanceof ORPCError && error.code === 'CONFLICT') invalidateSite(queryClient)
    }
  }

  const pending = form.formState.isSubmitting
  return (
    <form
      ref={formRef}
      noValidate
      aria-label="Edit diary entry"
      onSubmit={form.handleSubmit(save, () => setRefused((n) => n + 1))}
      className="flex flex-col gap-6"
    >
      <ChoiceChips
        legend="Where"
        choices={[
          ...areas.map((a) => ({ value: a.id, label: a.name })),
          { value: '', label: 'Site-wide' },
        ]}
        value={areaId}
        onChange={(id) => form.setValue('areaId', id, { shouldDirty: true })}
      />
      <WorkField form={form} phrases={DIARY_PHRASE_KEYS} />
      <WorkersField form={form} last={null} today={entry.entryOn} onTouched={() => {}} />
      <DelayField form={form} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="diary-date" className="font-semibold text-[13px]">
          Date
        </label>
        <NativeSelect
          id="diary-date"
          aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? 'diary-date-error' : undefined}
          {...form.register('entryOn')}
        >
          {editDays(entry).map((day) => (
            <option key={day} value={day}>
              {formatDate(day)}
            </option>
          ))}
        </NativeSelect>
        <FieldError id="diary-date-error" message={dateError} />
      </div>
      {!online && (
        <p role="status" className="text-muted-foreground text-xs">
          You're offline. Changes to an entry need a connection.
        </p>
      )}
      <p role="alert" className="text-[13px] text-destructive empty:hidden">
        {refusal}
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={pending || !online}
          aria-busy={pending || undefined}
          className="max-md:h-11"
        >
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
      {discard.dialog}
    </form>
  )
}

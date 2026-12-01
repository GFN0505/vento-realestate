import { DIARY_PHRASES, type DiaryPhraseKey } from '@vento/shared'
import { PlusIcon } from 'lucide-react'
import type { UseFormReturn } from 'react-hook-form'
import { Textarea } from '@/components/ui/textarea'
import { FieldError } from './choice-chips'
import type { EntryFormValues } from './entry-values'

type Props = { form: UseFormReturn<EntryFormValues>; phrases: readonly DiaryPhraseKey[] }

/** Work done, with phrase chips that add their words (and remember which were used). */
export function WorkField({ form, phrases }: Props) {
  const error = form.formState.errors.workDone?.message
  const used = form.watch('phraseKeys')

  function addPhrase(key: DiaryPhraseKey) {
    const text = form.getValues('workDone').trimEnd()
    const label = DIARY_PHRASES[key]
    const next = text === '' ? `${label}. ` : `${text}${/[.!?]$/.test(text) ? '' : '.'} ${label}. `
    form.setValue('workDone', next, { shouldDirty: true })
    if (!used.includes(key)) form.setValue('phraseKeys', [...used, key], { shouldDirty: true })
    form.setFocus('workDone')
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="diary-work" className="font-semibold text-[13px]">
        Work done
      </label>
      <Textarea
        id="diary-work"
        rows={3}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="done"
        placeholder="What happened on site today"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'diary-work-error' : undefined}
        className="min-h-24 text-[15px] leading-relaxed"
        {...form.register('workDone')}
      />
      <FieldError id="diary-work-error" message={error} />
      {/* On phones the chips scroll sideways; the fade at the edge says there are more. */}
      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 mask-r-from-85% sm:mx-0 sm:flex-wrap sm:px-0 sm:mask-none">
        {phrases.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => addPhrase(key)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border bg-muted px-3 font-medium text-[13px] outline-hidden transition-colors hover:bg-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring active:opacity-80 md:min-h-9"
          >
            <PlusIcon aria-hidden className="size-3.5" />
            {DIARY_PHRASES[key]}
          </button>
        ))}
      </div>
    </div>
  )
}

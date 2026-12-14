import { useQueryClient } from '@tanstack/react-query'
import type { ApplicationForm } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection, useOnline } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { useSaveShortcut, useUnsavedGuard } from '@/lib/use-unsaved-guard'
import { cn } from '@/lib/utils'
import { applicationFormQuery } from '../applications/applications-queries'
import { focusFirst } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { DeclarationCard, IntroCard, QuestionsCard } from './application-form-fields'
import {
  FORM_FIELD_ORDER,
  type FormField,
  type FormValues,
  fieldProblem,
  parseForm,
  sameValues,
  valuesFrom,
} from './application-form-values'
import { FORM_COPY } from './application-form-words'
import { FormPreview } from './form-preview'

export const FORM_ID = 'application-form'
const PREVIEW_ID = 'application-form-preview'

type Props = { form: ApplicationForm; onDirty: (dirty: boolean) => void }

/**
 * One company's form (pattern: settings page; application-form.md §7): the questions, intro and
 * declaration on the left, the live preview on the right (below on phones), **Save form** pinned
 * above the tabs on phones. Read-only without Documents edit for that company.
 */
export function ApplicationFormForm({ form, onDirty }: Props) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const readOnly = !form.can.edit
  const [saved, setSaved] = useState(() => valuesFrom(form))
  const [values, setValues] = useState(saved)
  const [problems, setProblems] = useState<Partial<Record<FormField, string>>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const [version, setVersion] = useState(form.version)
  const dirty = !readOnly && !sameValues(values, saved)
  const guard = useUnsavedGuard(dirty)
  useSaveShortcut(dirty && !pending, () => void save())
  useEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  const set = (patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }))
    setError(null)
    setProblems((p) => {
      const next = { ...p }
      for (const key of Object.keys(patch)) delete next[key as FormField]
      return next
    })
  }
  const blur = (field: FormField) => {
    const problem = fieldProblem(field, values)
    setProblems(({ [field]: _, ...rest }) => (problem ? { ...rest, [field]: problem } : rest))
  }

  async function save() {
    if (pending || readOnly) return
    setError(null)
    const parsed = parseForm(values)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(FORM_ID, FORM_FIELD_ORDER, parsed.problems)
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const next = await client.sales.applicationForm.save({
        entityId: form.entityId,
        expectedVersion: version,
        ...parsed.draft,
      })
      queryClient.setQueryData(applicationFormQuery(form.entityId).queryKey, next)
      const fresh = valuesFrom(next)
      setSaved(fresh)
      setValues(fresh)
      setVersion(next.version)
      toast.success(FORM_COPY.saved, SALES_TOAST)
    } catch (caught) {
      setError(caught)
      // Someone saved first: the next save goes on top of theirs, with what this person typed.
      if (errorReason(caught) === 'stale') {
        const latest = await queryClient
          .fetchQuery({ ...applicationFormQuery(form.entityId), staleTime: 0 })
          .catch(() => null)
        if (latest) setVersion(latest.version)
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className={cn('flex flex-col gap-4', !readOnly && 'pb-24 md:pb-0')}
    >
      {readOnly && <ReadOnlyNote>{FORM_COPY.readOnly(form.companyName)}</ReadOnlyNote>}
      <div
        className={cn(
          'grid items-start gap-4',
          !readOnly && '2xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]',
        )}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <QuestionsCard
            questions={values.questions}
            readOnly={readOnly}
            onChange={(questions) => set({ questions })}
          />
          <IntroCard
            id={`${FORM_ID}-intro`}
            value={values.intro}
            error={problems.intro}
            readOnly={readOnly}
            onChange={(intro) => set({ intro })}
            onBlur={() => blur('intro')}
          />
          <DeclarationCard
            id={`${FORM_ID}-declaration`}
            value={values.declaration}
            error={problems.declaration}
            readOnly={readOnly}
            onChange={(declaration) => set({ declaration })}
            onBlur={() => blur('declaration')}
          />
          <p className="px-1 text-[13px] text-muted-foreground">
            {FORM_COPY.fixed}
            {form.updatedByName && ` ${FORM_COPY.updatedBy(form.updatedByName)}`}
          </p>
        </div>
        {!readOnly && (
          <aside
            id={PREVIEW_ID}
            aria-label={FORM_COPY.preview}
            tabIndex={-1}
            className="min-w-0 scroll-mt-4 outline-hidden 2xl:sticky 2xl:top-4"
          >
            <FormPreview values={values} entityId={form.entityId} company={form.companyName} />
          </aside>
        )}
      </div>
      {!readOnly && (
        <div className="max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2">
          <div className="flex flex-col gap-3 md:flex-row-reverse md:items-center md:justify-start">
            <div className="flex gap-2 md:contents">
              {/* Until the preview sits beside the fields, one tap jumps down to it. */}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const preview = document.getElementById(PREVIEW_ID)
                  preview?.scrollIntoView({ block: 'start' })
                  preview?.focus({ preventScroll: true })
                }}
                className="max-md:h-11 md:order-1 2xl:hidden"
              >
                {FORM_COPY.preview}
              </Button>
              <Button
                type="submit"
                disabled={pending || !online || !dirty}
                aria-busy={pending || undefined}
                className="max-md:h-11 max-md:flex-1"
              >
                {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
                {FORM_COPY.save}
              </Button>
            </div>
            <div className="min-w-0 flex-1 md:order-2">
              <SaveErrorAlert error={error} />
            </div>
          </div>
        </div>
      )}
      <UnsavedChangesDialog guard={guard} title={FORM_COPY.discardTitle} />
    </form>
  )
}
